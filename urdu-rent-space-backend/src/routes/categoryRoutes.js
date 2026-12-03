const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../middleware/auth');
const prisma = require('../config/prisma');
const asyncHandler = require('../middleware/asyncHandler');

const CATEGORY_INCLUDE = {
  subcategories: {
    orderBy: { order: 'asc' },
    include: { formFields: { orderBy: { order: 'asc' } } }
  }
};

// `code` is the app-level string slug (e.g. "vehicles") that the rest of
// the app references Category/Subcategory by — surfaced as `id` in the API
// response to match the field the frontend already reads, distinct from the
// Postgres UUID primary key (surfaced as `uuid`).
const serializeSubcategory = (sub) => ({
  ...sub,
  id: sub.code,
  uuid: sub.id,
  code: undefined
});

const serializeCategory = (category) => ({
  ...category,
  id: category.code,
  uuid: category.id,
  code: undefined,
  subcategories: (category.subcategories || []).map(serializeSubcategory)
});

// @route   GET /api/v1/categories
router.get('/', asyncHandler(async (req, res) => {
  const categories = await prisma.category.findMany({
    where: { active: true },
    orderBy: { order: 'asc' },
    include: CATEGORY_INCLUDE
  });
  res.json({ success: true, data: categories.map(serializeCategory) });
}));

// @route   GET /api/v1/categories/:id
router.get('/:id', asyncHandler(async (req, res) => {
  const category = await prisma.category.findUnique({
    where: { code: req.params.id },
    include: CATEGORY_INCLUDE
  });
  if (!category) {
    return res.status(404).json({ success: false, message: 'Category not found' });
  }
  res.json({ success: true, data: serializeCategory(category) });
}));

// @route   POST /api/v1/categories (Admin only)
router.post('/', protect, authorize('admin'), asyncHandler(async (req, res) => {
  const { id, subcategories, ...rest } = req.body;
  const category = await prisma.category.create({
    data: {
      ...rest,
      code: id,
      subcategories: subcategories?.length
        ? {
          create: subcategories.map(({ id: subId, formFields, ...subRest }) => ({
            ...subRest,
            code: subId,
            formFields: formFields?.length ? { create: formFields } : undefined
          }))
        }
        : undefined
    },
    include: CATEGORY_INCLUDE
  });
  res.status(201).json({ success: true, data: serializeCategory(category) });
}));

// @route   PUT /api/v1/categories/:id (Admin only)
router.put('/:id', protect, authorize('admin'), asyncHandler(async (req, res) => {
  const { id, subcategories, ...rest } = req.body;
  try {
    const category = await prisma.category.update({
      where: { code: req.params.id },
      data: { ...rest, code: id },
      include: CATEGORY_INCLUDE
    });
    res.json({ success: true, data: serializeCategory(category) });
  } catch (err) {
    if (err.code === 'P2025') {
      return res.status(404).json({ success: false, message: 'Category not found' });
    }
    throw err;
  }
}));

// @route   DELETE /api/v1/categories/:id (Admin only)
router.delete('/:id', protect, authorize('admin'), asyncHandler(async (req, res) => {
  try {
    await prisma.category.delete({ where: { code: req.params.id } });
    res.json({ success: true, message: 'Category deleted' });
  } catch (err) {
    if (err.code === 'P2025') {
      return res.status(404).json({ success: false, message: 'Category not found' });
    }
    throw err;
  }
}));

module.exports = router;
module.exports.CATEGORY_INCLUDE = CATEGORY_INCLUDE;
module.exports.serializeCategory = serializeCategory;
