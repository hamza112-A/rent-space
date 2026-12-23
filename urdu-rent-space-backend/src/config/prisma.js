const { PrismaClient, Prisma } = require('@prisma/client');

// Prisma's Decimal fields (pricing, ratings, earnings, deposits, etc.) come
// back from the query engine as Decimal.js instances. JSON.stringify calls
// their toJSON(), which returns a *string* ("150.00"), not a number — so
// every such field silently turned into a string the moment Mongoose Numbers
// were replaced with Prisma Decimals, breaking any frontend code that calls
// .toFixed()/.toLocaleString() on it. Converting to a plain number here,
// once, for every query result, is simpler and safer than chasing every call
// site across both controllers and the frontend.
function convertDecimals(value) {
  if (value === null || value === undefined) return value;
  if (value instanceof Prisma.Decimal) return value.toNumber();
  if (Array.isArray(value)) return value.map(convertDecimals);
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    for (const key of Object.keys(value)) {
      value[key] = convertDecimals(value[key]);
    }
    return value;
  }
  return value;
}

// One client for the whole process — Prisma already pools connections
// internally, so there is no need (and no safe way) to create more than one
// of these outside of tests.
const prisma = new PrismaClient().$extends({
  query: {
    $allModels: {
      async $allOperations({ args, query }) {
        const result = await query(args);
        return convertDecimals(result);
      },
    },
  },
});

module.exports = prisma;
