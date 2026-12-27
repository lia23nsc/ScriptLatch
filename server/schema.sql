PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  mode TEXT NOT NULL CHECK(mode IN ('once','offline')), created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS builds (
  id TEXT PRIMARY KEY, product TEXT NOT NULL REFERENCES products(id), created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS by_product ON builds(product,created);
CREATE TABLE IF NOT EXISTS licenses (
  id TEXT PRIMARY KEY, digest TEXT NOT NULL UNIQUE, tail TEXT NOT NULL,
  mode TEXT NOT NULL CHECK(mode IN ('once','offline')), product TEXT REFERENCES products(id),
  state TEXT NOT NULL CHECK(state IN ('new','running','retry','done','active','replaced')),
  device TEXT, build TEXT REFERENCES builds(id), attempt TEXT, exit INTEGER, note TEXT NOT NULL,
  prior TEXT UNIQUE REFERENCES licenses(id), created INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS by_change ON licenses(updated);
CREATE INDEX IF NOT EXISTS by_state ON licenses(state);
CREATE UNIQUE INDEX IF NOT EXISTS one_attempt ON licenses(device,build,attempt);
CREATE TABLE IF NOT EXISTS requests (
  id TEXT PRIMARY KEY, license TEXT NOT NULL REFERENCES licenses(id),
  device TEXT NOT NULL, reason TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('pending','approved','rejected')),
  replacement TEXT, created INTEGER NOT NULL, decided INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS one_request ON requests(license) WHERE state='pending';
CREATE INDEX IF NOT EXISTS by_request ON requests(state,created);
CREATE TABLE IF NOT EXISTS events (
  ordinal INTEGER PRIMARY KEY, license TEXT NOT NULL, action TEXT NOT NULL,
  device TEXT, at INTEGER NOT NULL, exit INTEGER
);
CREATE TRIGGER IF NOT EXISTS issue_log AFTER INSERT ON licenses BEGIN
  INSERT INTO events(license,action,at) VALUES (NEW.id,'new',NEW.created);
END;
CREATE TRIGGER IF NOT EXISTS change_log AFTER UPDATE OF state ON licenses WHEN OLD.state <> NEW.state BEGIN
  INSERT INTO events(license,action,device,at,exit) VALUES (NEW.id,NEW.state,NEW.device,NEW.updated,NEW.exit);
END;
CREATE TRIGGER IF NOT EXISTS request_log AFTER INSERT ON requests BEGIN
  INSERT INTO events(license,action,device,at) VALUES (NEW.license,'pending',NEW.device,NEW.created);
END;
CREATE TRIGGER IF NOT EXISTS decision_log AFTER UPDATE OF state ON requests WHEN OLD.state <> NEW.state BEGIN
  INSERT INTO events(license,action,device,at) VALUES (NEW.license,NEW.state,NEW.device,NEW.decided);
END;
CREATE TABLE IF NOT EXISTS limits (bucket TEXT PRIMARY KEY, count INTEGER NOT NULL, until INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS expiry ON limits(until);
