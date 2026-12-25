-- Vydání 2026-12: nové tabulky a smazání fio_api_calls bez dotazů drizzle-kitu.
-- Pouští se po 2026-12-pre-push.sql a před `yarn db:push` (ten pak jen doplní zbytek a na nic se neptá).
-- Definice jsou opsané z drizzle/0000_baseline.sql. Jedna transakce; druhý běh skončí chybou
-- „already exists“ a nic nezmění.
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/release/2026-12-new-tables.sql
BEGIN;

CREATE TYPE "public"."payment_request_kind" AS ENUM('premium', 'donation');
CREATE TYPE "public"."payment_request_status" AS ENUM('pending', 'paid', 'expired', 'cancelled', 'refunded');
CREATE TABLE "idempotency_keys" (
	"user_id" text NOT NULL,
	"key" text NOT NULL,
	"operation_name" text NOT NULL,
	"claim_id" text NOT NULL,
	"response" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_user_id_key_pk" PRIMARY KEY("user_id","key")
);
CREATE TABLE "payment_credits" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"payment_request_id" text NOT NULL,
	"plan" "subscription_plan" NOT NULL,
	"amount" numeric(10, 2) NOT NULL,
	"currency" text DEFAULT 'CZK' NOT NULL,
	"transaction_id" text,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"refunded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_credits_payment_request_id_unique" UNIQUE("payment_request_id")
);
CREATE TABLE "payment_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text,
	"kind" "payment_request_kind" NOT NULL,
	"plan" "subscription_plan",
	"reference" text NOT NULL,
	"remote_id" text NOT NULL,
	"status" "payment_request_status" DEFAULT 'pending' NOT NULL,
	"amount" numeric(10, 2),
	"currency" text DEFAULT 'CZK' NOT NULL,
	"variable_symbol" text NOT NULL,
	"account" text NOT NULL,
	"iban" text NOT NULL,
	"card_url" text,
	"expires_at" timestamp with time zone,
	"paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payment_requests_reference_unique" UNIQUE("reference"),
	CONSTRAINT "payment_requests_remote_id_unique" UNIQUE("remote_id")
);
ALTER TABLE "idempotency_keys" ADD CONSTRAINT "idempotency_keys_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payment_credits" ADD CONSTRAINT "payment_credits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payment_requests" ADD CONSTRAINT "payment_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "idempotency_keys_created_at_idx" ON "idempotency_keys" USING btree ("created_at");
CREATE INDEX "payment_credits_user_id_idx" ON "payment_credits" USING btree ("user_id");
CREATE INDEX "payment_requests_user_kind_status_idx" ON "payment_requests" USING btree ("user_id","kind","status");

DROP TABLE "fio_api_calls";

COMMIT;
