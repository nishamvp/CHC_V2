ALTER TABLE "organizations" ADD COLUMN "slug" TEXT;

-- give every existing org a unique slug, then name the first one properly
UPDATE "organizations" SET "slug" = 'org-' || "id";
UPDATE "organizations" SET "slug" = 'al-bataeh'
WHERE "id" = (SELECT "id" FROM "organizations" ORDER BY "createdAt" LIMIT 1);

ALTER TABLE "organizations" ALTER COLUMN "slug" SET NOT NULL;
ALTER TABLE "users" ADD COLUMN "phone" TEXT;

DROP INDEX "users_username_key";
DROP INDEX "users_email_key";

CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");
CREATE UNIQUE INDEX "users_organizationId_username_key" ON "users"("organizationId", "username");
CREATE UNIQUE INDEX "users_organizationId_email_key" ON "users"("organizationId", "email");