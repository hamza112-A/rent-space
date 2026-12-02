const { PrismaClient } = require('@prisma/client');

// One client for the whole process — Prisma already pools connections
// internally, so there is no need (and no safe way) to create more than one
// of these outside of tests.
const prisma = new PrismaClient();

module.exports = prisma;
