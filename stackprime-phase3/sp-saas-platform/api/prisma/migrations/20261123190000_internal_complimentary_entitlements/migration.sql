-- Internal complimentary entitlements are explicitly marked.
-- Existing customer and manual entitlements remain false by default.
ALTER TABLE "Entitlement"
ADD COLUMN "isInternalComplimentary" BOOLEAN NOT NULL DEFAULT false;