-- SP Fast Enterprise: additional PostgreSQL integrity constraints.
-- REVIEW ONLY: do not execute against a database yet.

-- Exactly one executor per monitoring assignment.
ALTER TABLE "MonitoringAssignment"
ADD CONSTRAINT "MonitoringAssignment_exactly_one_executor_check"
CHECK (
    (CASE WHEN "deviceId" IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN "probeNodeId" IS NOT NULL THEN 1 ELSE 0 END) +
    (CASE WHEN "privateProbeNodeId" IS NOT NULL THEN 1 ELSE 0 END) = 1
);

-- Monitoring interval: 15 seconds to 24 hours.
ALTER TABLE "MonitoringCheck"
ADD CONSTRAINT "MonitoringCheck_interval_bounds_check"
CHECK ("intervalSeconds" BETWEEN 15 AND 86400);

-- Monitoring timeout: 100 ms to 120 seconds.
ALTER TABLE "MonitoringCheck"
ADD CONSTRAINT "MonitoringCheck_timeout_bounds_check"
CHECK ("timeoutMs" BETWEEN 100 AND 120000);

-- Timeout must not exceed the monitoring interval.
ALTER TABLE "MonitoringCheck"
ADD CONSTRAINT "MonitoringCheck_timeout_within_interval_check"
CHECK ("timeoutMs" <= ("intervalSeconds" * 1000));

-- Run attempt count cannot be negative.
ALTER TABLE "MonitoringRun"
ADD CONSTRAINT "MonitoringRun_nonnegative_attempts_check"
CHECK ("attempts" >= 0);

-- Measurement values must be within valid ranges.
ALTER TABLE "MonitoringMeasurement"
ADD CONSTRAINT "MonitoringMeasurement_valid_metrics_check"
CHECK (
    ("latencyMs" IS NULL OR
        ("latencyMs" >= 0 AND "latencyMs" < 'Infinity'::double precision))
    AND
    ("jitterMs" IS NULL OR
        ("jitterMs" >= 0 AND "jitterMs" < 'Infinity'::double precision))
    AND
    ("downloadMbps" IS NULL OR
        ("downloadMbps" >= 0 AND "downloadMbps" < 'Infinity'::double precision))
    AND
    ("uploadMbps" IS NULL OR
        ("uploadMbps" >= 0 AND "uploadMbps" < 'Infinity'::double precision))
    AND
    ("packetLossPct" IS NULL OR
        ("packetLossPct" >= 0 AND "packetLossPct" <= 100))
    AND
    ("availabilityPct" IS NULL OR
        ("availabilityPct" >= 0 AND "availabilityPct" <= 100))
);

-- Alert thresholds and duration must be valid.
ALTER TABLE "AlertPolicy"
ADD CONSTRAINT "AlertPolicy_nonnegative_duration_check"
CHECK ("durationSeconds" >= 0);

ALTER TABLE "AlertPolicy"
ADD CONSTRAINT "AlertPolicy_valid_threshold_check"
CHECK (
    "threshold" >= 0
    AND "threshold" < 'Infinity'::double precision
    AND (
        "metric" NOT IN ('PACKET_LOSS_PCT', 'AVAILABILITY_PCT')
        OR "threshold" <= 100
    )
);