# Put it online (test only)
1. Create a new private repository on github.com.
2. Unzip, then upload everything INSIDE the gym-web folder (keep the public and prisma folders).
3. On render.com: New > Blueprint, pick the repository.
4. Enter OWNER_PHONE (e.g. +255...) and OWNER_PASSWORD (10+ characters), then deploy.
5. Staff app: https://YOUR-SITE/   Member app: https://YOUR-SITE/member.html

# Test
1. Staff: log in, add a plan, register a member (note the number and code).
2. Member (on your phone): activate, log in. It should say NOT ACTIVE.
3. Staff: record a payment. Member page shows ACTIVE within 30 seconds.
4. Staff: scan the member's QR. The visit appears on the member page.
