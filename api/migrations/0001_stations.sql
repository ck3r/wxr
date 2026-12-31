-- Personal weather stations and their readings (BACKLOG P1-1).

CREATE TABLE stations (
	id TEXT PRIMARY KEY,
	key_hash TEXT NOT NULL UNIQUE, -- SHA-256 of the station key, hex; the key itself is never stored
	created_at INTEGER NOT NULL    -- unix seconds
) STRICT;

-- One row per station, sensor and second, in the SI units of api/src/readings.js.
-- WITHOUT ROWID: the primary key is the only index, so a reading costs one written row,
-- and the latest reading is one step from the end of the key.
CREATE TABLE readings (
	station_id TEXT NOT NULL REFERENCES stations (id) ON DELETE CASCADE,
	sensor TEXT NOT NULL,
	time INTEGER NOT NULL,         -- unix seconds
	temperature REAL,
	humidity REAL,
	pressure REAL,
	wind_speed REAL,
	wind_gust REAL,
	wind_direction REAL,
	rain_total REAL,
	light REAL,
	uv REAL,
	battery REAL,
	PRIMARY KEY (station_id, sensor, time)
) STRICT, WITHOUT ROWID;
