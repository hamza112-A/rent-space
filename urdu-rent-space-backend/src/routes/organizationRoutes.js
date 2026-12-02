const express = require('express');
const router = express.Router();
const { protect, ownerOnly } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const prisma = require('../config/prisma');

// Plan id is checked directly against the user's live subscription rather
// than the (possibly stale, lazily-synced) cached features blob — same
// pattern as the business-plan gate in listingRoutes.js's bulk-upload route.
const isBusinessPlan = (user) => user.subscriptionPlan === 'business';

const ORG_INCLUDE = {
  owner: { select: { id: true, fullName: true, email: true } },
  memberships: {
    include: { user: { select: { id: true, fullName: true, email: true, phone: true } } }
  }
};

const serializeOrg = (org) => ({
  id: org.id,
  name: org.name,
  owner: org.owner,
  createdAt: org.createdAt,
  members: org.memberships.map((m) => ({ user: m.user, role: m.role, addedAt: m.addedAt }))
});

const getOrCreateOrganization = async (user) => {
  let org = await prisma.organization.findUnique({ where: { ownerId: user.id }, include: ORG_INCLUDE });
  if (!org) {
    org = await prisma.organization.create({
      data: { name: `${user.fullName}'s Team`, ownerId: user.id },
      include: ORG_INCLUDE
    });
    await prisma.user.update({ where: { id: user.id }, data: { organizationId: org.id, organizationRole: 'owner' } });
  }
  return org;
};

// @route   GET /api/v1/organizations/me
// @desc    Get the current user's team (as owner or member); auto-creates
//          the organization for a Business-plan owner on first visit.
// @access  Private (owner role)
router.get('/me', protect, ownerOnly, asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({ where: { id: req.user.id } });

  if (user.organizationId) {
    const org = await prisma.organization.findUnique({ where: { id: user.organizationId }, include: ORG_INCLUDE });
    if (org) {
      return res.json({ success: true, data: { organization: serializeOrg(org), myRole: user.organizationRole } });
    }
  }

  if (!isBusinessPlan(user)) {
    return res.status(403).json({
      success: false,
      message: 'Team accounts are available on the Business plan only.',
      upgradeRequired: true
    });
  }

  const org = await getOrCreateOrganization(user);
  res.json({ success: true, data: { organization: serializeOrg(org), myRole: 'owner' } });
}));

// @route   POST /api/v1/organizations/members
// @desc    Add an existing registered user to the team by email
// @access  Private (organization owner only)
router.post('/members', protect, ownerOnly, asyncHandler(async (req, res) => {
  const { email } = req.body;
  if (!email) {
    return res.status(400).json({ success: false, message: 'Email is required' });
  }

  const user = await prisma.user.findUnique({ where: { id: req.user.id } });
  if (!isBusinessPlan(user)) {
    return res.status(403).json({
      success: false,
      message: 'Team accounts are available on the Business plan only.',
      upgradeRequired: true
    });
  }

  const org = await getOrCreateOrganization(user);

  const invitee = await prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
  if (!invitee) {
    return res.status(404).json({
      success: false,
      message: 'No registered user found with that email. They need to sign up first.'
    });
  }
  if (invitee.id === user.id) {
    return res.status(400).json({ success: false, message: "You're already the team owner." });
  }
  if (invitee.organizationId) {
    return res.status(400).json({ success: false, message: 'That user already belongs to a team.' });
  }

  await prisma.$transaction([
    prisma.organizationMember.create({ data: { organizationId: org.id, userId: invitee.id, role: 'staff' } }),
    prisma.user.update({ where: { id: invitee.id }, data: { organizationId: org.id, organizationRole: 'staff' } })
  ]);

  const populated = await prisma.organization.findUnique({ where: { id: org.id }, include: ORG_INCLUDE });
  res.json({ success: true, message: `${invitee.fullName} added to your team`, data: serializeOrg(populated) });
}));

// @route   PUT /api/v1/organizations/members/:userId
// @desc    Change a team member's role (admin/staff)
// @access  Private (organization owner only)
router.put('/members/:userId', protect, ownerOnly, asyncHandler(async (req, res) => {
  const { role } = req.body;
  if (!['admin', 'staff'].includes(role)) {
    return res.status(400).json({ success: false, message: 'Role must be admin or staff' });
  }

  const org = await prisma.organization.findUnique({ where: { ownerId: req.user.id } });
  if (!org) {
    return res.status(404).json({ success: false, message: 'Organization not found' });
  }

  const membership = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: org.id, userId: req.params.userId } }
  });
  if (!membership) {
    return res.status(404).json({ success: false, message: 'Member not found' });
  }

  await prisma.$transaction([
    prisma.organizationMember.update({ where: { id: membership.id }, data: { role } }),
    prisma.user.update({ where: { id: req.params.userId }, data: { organizationRole: role } })
  ]);

  res.json({ success: true, message: 'Member role updated' });
}));

// @route   DELETE /api/v1/organizations/members/:userId
// @desc    Remove a team member
// @access  Private (organization owner only)
router.delete('/members/:userId', protect, ownerOnly, asyncHandler(async (req, res) => {
  const org = await prisma.organization.findUnique({ where: { ownerId: req.user.id } });
  if (!org) {
    return res.status(404).json({ success: false, message: 'Organization not found' });
  }

  const membership = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: org.id, userId: req.params.userId } }
  });
  if (!membership) {
    return res.status(404).json({ success: false, message: 'Member not found' });
  }

  await prisma.$transaction([
    prisma.organizationMember.delete({ where: { id: membership.id } }),
    prisma.user.update({ where: { id: req.params.userId }, data: { organizationId: null, organizationRole: null } })
  ]);

  res.json({ success: true, message: 'Member removed' });
}));

module.exports = router;
