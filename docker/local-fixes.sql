-- The no-Twilio OTP path upserts with ON CONFLICT (phone), but the dumped
-- schema has no matching unique index.
CREATE UNIQUE INDEX IF NOT EXISTS rr_phone_otp_phone_unique_idx
  ON public.rr_phone_otp (phone);
