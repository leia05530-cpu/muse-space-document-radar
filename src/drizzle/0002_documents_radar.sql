DROP TABLE entries;
--> statement-breakpoint
DROP TABLE entry_details;
--> statement-breakpoint
CREATE TABLE documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '证件',
  owner TEXT NOT NULL DEFAULT '',
  expiry_date TEXT NOT NULL,
  issue_date TEXT,
  location TEXT NOT NULL DEFAULT '',
  remind_days INTEGER NOT NULL DEFAULT 30,
  cost_note TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  archived INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE renewals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id INTEGER NOT NULL,
  old_expiry TEXT NOT NULL,
  new_expiry TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  renewed_at INTEGER NOT NULL
);
