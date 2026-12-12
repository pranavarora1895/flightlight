-- Alerts: "alert at or below $X" plus "alert on a Y% drop" replace the min/max range.
ALTER TABLE users ADD COLUMN alert_below INTEGER NOT NULL DEFAULT 2400;
UPDATE users SET alert_below = alert_max;
ALTER TABLE users ADD COLUMN alert_drop_pct INTEGER NOT NULL DEFAULT 10;
ALTER TABLE users ADD COLUMN split_enabled INTEGER NOT NULL DEFAULT 0;
-- Max stops is now "each way" and capped at 3 (= any), matching Google Flights filters.
UPDATE users SET max_stops = 3 WHERE max_stops > 3;

-- One row per grid cell per day it was checked. Replaces the KV price records.
CREATE TABLE price_points (
  route_key  TEXT NOT NULL,
  mode       TEXT NOT NULL,
  dep_date   TEXT NOT NULL,
  ret_date   TEXT NOT NULL,
  checked_on TEXT NOT NULL,
  price      INTEGER NOT NULL,
  legs       TEXT,
  PRIMARY KEY (route_key, mode, dep_date, ret_date, checked_on)
);
CREATE INDEX idx_price_points_recent ON price_points (route_key, mode, checked_on);

-- Live itinerary details for the cheapest cells (airline, stops, booking link).
CREATE TABLE fare_details (
  route_key     TEXT NOT NULL,
  dep_date      TEXT NOT NULL,
  ret_date      TEXT NOT NULL,
  checked_at    TEXT NOT NULL,
  price         INTEGER NOT NULL,
  airline       TEXT NOT NULL,
  outbound_stops INTEGER NOT NULL,
  route_path    TEXT NOT NULL,
  booking_url   TEXT NOT NULL,
  PRIMARY KEY (route_key, dep_date, ret_date)
);
