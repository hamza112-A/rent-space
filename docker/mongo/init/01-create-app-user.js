// Runs once against an empty /data/db volume (mongo's own
// docker-entrypoint-initdb.d convention) as the root user. Creates the
// app-level user that compose.override.yaml's MONGODB_URI connects as,
// scoped to just its own database instead of using the root credentials.
const dbName = process.env.MONGO_DB || 'rent-space';
const appUser = process.env.MONGO_APP_USER || 'rentspace';
const appPassword = process.env.MONGO_APP_PASSWORD || 'rentspace';

db = db.getSiblingDB(dbName);

db.createUser({
  user: appUser,
  pwd: appPassword,
  roles: [{ role: 'readWrite', db: dbName }]
});
