import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import express from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const db = new PrismaClient();
const { QR_SECRET, OWNER_PHONE, OWNER_PASSWORD, PORT = 3000 } = process.env;
if (!QR_SECRET || !OWNER_PHONE || (OWNER_PASSWORD ?? "").length < 10)
  throw new Error("Set QR_SECRET, OWNER_PHONE and OWNER_PASSWORD (10+ characters)");
await db.owner.upsert({
  where: { phone: OWNER_PHONE }, update: {},
  create: { phone: OWNER_PHONE, passwordHash: await bcrypt.hash(OWNER_PASSWORD, 12) },
});

const app = express();
app.set("trust proxy", 1);
app.use(express.json({ limit: "10kb" }), express.static("public"));
const limit = rateLimit({ windowMs: 900_000, limit: 20 });
const sha = (s) => createHash("sha256").update(s).digest("hex");
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const text = (v, min = 1) => (typeof v === "string" && v.trim().length >= min && v.length <= 72 ? v.trim() : fail(400, "Check your input"));
const int = (v, max) => (Number.isInteger(+v) && +v > 0 && +v <= max ? +v : fail(400, "Check the number"));

async function startSession(res, kind, subjectId) {
  const token = randomBytes(32).toString("base64url");
  await db.session.create({ data: { tokenHash: sha(token), kind, subjectId, expiresAt: new Date(Date.now() + 43_200_000) } });
  res.json({ token });
}
const only = (kind) => async (req, res, next) => {
  const token = (req.headers.authorization ?? "").replace("Bearer ", "");
  const s = await db.session.findUnique({ where: { tokenHash: sha(token) } });
  if (!s || s.kind !== kind || s.expiresAt < new Date()) fail(401, "Please log in");
  const who = await db[kind].findUnique({ where: { id: s.subjectId } });
  res.locals.me = who ?? fail(401, "Please log in");
  next();
};
const staff = only("owner"), member = only("member");

app.post("/api/staff/login", limit, async (req, res) => {
  const o = await db.owner.findUnique({ where: { phone: text(req.body?.phone) } });
  if (!o || !(await bcrypt.compare(text(req.body.password), o.passwordHash))) fail(401, "Wrong phone or password");
  await startSession(res, "owner", o.id);
});
app.get("/api/staff/data", staff, async (_req, res) => {
  const { organizationId } = res.locals.me;
  const eat = new Date(Date.now() + 10_800_000).toISOString(); // East Africa Time
  const today = new Date(`${eat.slice(0, 10)}T00:00:00+03:00`);
  const month = new Date(`${eat.slice(0, 7)}-01T00:00:00+03:00`);
  const [members, plans, visits, revenue] = await Promise.all([
    db.member.findMany({
      where: { organizationId }, orderBy: { fullName: "asc" },
      select: { id: true, fullName: true, memberNo: true, phone: true, subscriptions: { orderBy: { endsAt: "desc" }, take: 1 } },
    }),
    db.plan.findMany({ where: { organizationId } }),
    db.attendance.count({ where: { at: { gte: today }, member: { organizationId } } }),
    db.subscription.aggregate({ _sum: { priceTzs: true }, where: { createdAt: { gte: month }, member: { organizationId } } }),
  ]);
  res.json({ members, plans, visits, revenue: revenue._sum.priceTzs ?? 0 });
});
app.post("/api/staff/plans", staff, async (req, res) => {
  const { name, priceTzs, days } = req.body ?? {};
  res.json(await db.plan.create({ data: { organizationId: res.locals.me.organizationId, name: text(name), priceTzs: int(priceTzs, 100_000_000), days: int(days, 3650) } }));
});
const newCode = () => String(randomInt(100000, 1000000));
const phoneOf = (v) => {
  let d = text(v, 9).replace(/\D/g, "");
  if (d.startsWith("0")) d = "255" + d.slice(1); else if (d.length === 9) d = "255" + d;
  return "+" + d;
};
const byPhone = async (v) => {
  const found = await db.member.findMany({ where: { phone: { endsWith: phoneOf(v).slice(-9) } }, take: 2 });
  return found.length === 1 ? found[0] : null;
};
const perPhone = rateLimit({
  windowMs: 900_000, limit: 5, skipSuccessfulRequests: true,
  keyGenerator: (req) => String(req.body?.phone ?? "").replace(/\D/g, "").slice(-9),
});
app.post("/api/staff/members", staff, async (req, res) => {
  const code = newCode();
  const m = await db.member.create({ data: {
    organizationId: res.locals.me.organizationId, fullName: text(req.body?.fullName, 2), phone: phoneOf(req.body.phone),
    memberNo: `GM-${randomBytes(4).toString("hex").toUpperCase()}`, codeHash: sha(code),
  } });
  res.json({ phone: m.phone, code });
});
const ownMember = async (res, id) =>
  (await db.member.findFirst({ where: { id: text(id), organizationId: res.locals.me.organizationId } })) ?? fail(404, "Member not found");
app.post("/api/staff/reset", staff, async (req, res) => {
  const m = await ownMember(res, req.body?.memberId), code = newCode();
  await db.$transaction([
    db.member.update({ where: { id: m.id }, data: { passwordHash: null, codeHash: sha(code) } }),
    db.session.deleteMany({ where: { kind: "member", subjectId: m.id } }),
  ]);
  res.json({ phone: m.phone, code });
});
app.post("/api/staff/edit", staff, async (req, res) => {
  const m = await ownMember(res, req.body?.memberId);
  const phone = phoneOf(req.body.phone);
  const clash = await db.member.findFirst({ where: { id: { not: m.id }, phone: { endsWith: phone.slice(-9) } } });
  if (clash) fail(400, "Another member already uses that phone");
  await db.member.update({ where: { id: m.id }, data: { fullName: text(req.body.fullName, 2), phone } });
  res.json({ ok: true });
});
app.post("/api/staff/delete", staff, async (req, res) => {
  const { id } = await ownMember(res, req.body?.memberId);
  await db.$transaction([
    db.attendance.deleteMany({ where: { memberId: id } }),
    db.subscription.deleteMany({ where: { memberId: id } }),
    db.session.deleteMany({ where: { kind: "member", subjectId: id } }),
    db.member.delete({ where: { id } }),
  ]);
  res.json({ ok: true });
});
app.post("/api/staff/pay", staff, async (req, res) => {
  const m = await ownMember(res, req.body?.memberId);
  const plan = (await db.plan.findFirst({ where: { id: text(req.body.planId), organizationId: m.organizationId } })) ?? fail(404, "Plan not found");
  const method = ["CASH", "MPESA", "AIRTEL", "MIXX", "HALOPESA", "BANK", "CARD"].includes(req.body.method) ? req.body.method : fail(400, "Bad method");
  await db.$transaction(async (tx) => {
    const last = await tx.subscription.findFirst({ where: { memberId: m.id, endsAt: { gt: new Date() } }, orderBy: { endsAt: "desc" } });
    const startsAt = last?.endsAt ?? new Date();
    await tx.subscription.create({ data: { memberId: m.id, planName: plan.name, priceTzs: plan.priceTzs, method, startsAt, endsAt: new Date(+startsAt + plan.days * 86_400_000) } });
  }, { isolationLevel: "Serializable" });
  res.json({ ok: true });
});

const sign = (s) => createHmac("sha256", QR_SECRET).update(s).digest("base64url");
app.post("/api/staff/checkin", staff, async (req, res) => {
  const value = String(req.body?.value ?? "").trim();
  let where = { memberNo: value.toUpperCase() };
  if (value.includes(".")) {
    const [id, exp, sig = ""] = value.split(".");
    const a = Buffer.from(sig), b = Buffer.from(sign(`${id}.${exp}`));
    if (a.length !== b.length || !timingSafeEqual(a, b) || +exp < Date.now()) fail(400, "QR expired or invalid");
    where = { id };
  }
  const now = new Date();
  const m = await db.member.findFirst({
    where: { ...where, organizationId: res.locals.me.organizationId },
    include: { subscriptions: { where: { startsAt: { lte: now }, endsAt: { gt: now } } } },
  });
  if (!m) fail(404, "Member not found");
  if (!m.subscriptions.length) fail(403, `${m.fullName}: no active membership`);
  const recent = await db.attendance.findFirst({ where: { memberId: m.id, at: { gt: new Date(now - 10_800_000) } } });
  if (!recent) await db.attendance.create({ data: { memberId: m.id } });
  res.json({ name: m.fullName });
});

app.post("/api/member/activate", limit, perPhone, async (req, res) => {
  const password = String(req.body?.password ?? "").trim();
  if (password.length < 4 || password.length > 10) fail(400, "Password must be 4 to 10 characters");
  const m = await byPhone(req.body?.phone);
  const { count } = await db.member.updateMany({
    where: { id: m?.id ?? "", codeHash: sha(text(req.body.code).toLowerCase()) },
    data: { passwordHash: await bcrypt.hash(password, 12), codeHash: null },
  });
  if (!count) fail(400, "Wrong phone number or code");
  res.json({ ok: true });
});
app.post("/api/member/login", limit, perPhone, async (req, res) => {
  const m = await byPhone(req.body?.phone);
  if (!m?.passwordHash || !(await bcrypt.compare(text(req.body.password), m.passwordHash))) fail(401, "Wrong phone number or password");
  await startSession(res, "member", m.id);
});
app.get("/api/member/me", member, async (_req, res) => {
  const { id, fullName, memberNo } = res.locals.me;
  const [subscriptions, attendance] = await Promise.all([
    db.subscription.findMany({ where: { memberId: id }, orderBy: { endsAt: "desc" }, take: 20 }),
    db.attendance.findMany({ where: { memberId: id }, orderBy: { at: "desc" }, take: 20 }),
  ]);
  const body = `${id}.${Date.now() + 60_000}`;
  res.json({ fullName, memberNo, subscriptions, attendance, qr: `${body}.${sign(body)}` });
});
app.use((err, _req, res, _next) => {
  const status = err.code === "P2002" ? 409 : err.status ?? 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 409 ? "Already exists. Try again or check the list" : status === 500 ? "Server error" : err.message });
});
app.listen(PORT);
