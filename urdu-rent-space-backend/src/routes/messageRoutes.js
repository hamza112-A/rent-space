const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const { protect } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const prisma = require('../config/prisma');
const { upload } = require('../middleware/upload');
const { uploadToCloudinary } = require('../services/uploadService');
const {
  isBlockedPair,
  CONVERSATION_INCLUDE,
  MESSAGE_INCLUDE,
  serializeConversation,
  serializeMessage
} = require('../services/conversationService');

// @route   GET /api/v1/messages (get all conversations for current user only)
router.get('/', protect, asyncHandler(async (req, res) => {
  const conversations = await prisma.conversation.findMany({
    where: { participants: { some: { userId: req.user.id } } },
    include: { ...CONVERSATION_INCLUDE, unreadCounts: { where: { userId: req.user.id } } },
    orderBy: { updatedAt: 'desc' }
  });

  // Attach a "Booking #..." chip when a booking exists between these two
  // participants for this conversation's listing, so a thread visually
  // distinguishes pre-booking inquiry from post-booking coordination.
  const conversationsWithBooking = await Promise.all(conversations.map(async (conv) => {
    const serialized = serializeConversation(conv, req.user.id);

    if (conv.listingId) {
      const otherParticipant = conv.participants.find((p) => p.userId !== req.user.id);
      if (otherParticipant) {
        const booking = await prisma.booking.findFirst({
          where: {
            listingId: conv.listingId,
            OR: [
              { renterId: req.user.id, ownerId: otherParticipant.userId },
              { renterId: otherParticipant.userId, ownerId: req.user.id }
            ]
          },
          select: { id: true, bookingId: true, status: true },
          orderBy: { createdAt: 'desc' }
        });
        if (booking) {
          serialized.booking = booking;
        }
      }
    }

    return serialized;
  }));

  res.json({ success: true, data: conversationsWithBooking });
}));

// @route   GET /api/v1/messages/:id/messages
router.get('/:id/messages', protect, asyncHandler(async (req, res) => {
  const conversation = await prisma.conversation.findUnique({
    where: { id: req.params.id },
    include: { participants: true }
  });

  if (!conversation) {
    return res.status(404).json({ success: false, message: 'Conversation not found' });
  }

  const isParticipant = conversation.participants.some((p) => p.userId === req.user.id);

  if (!isParticipant) {
    return res.status(403).json({ success: false, message: 'Not authorized to view this conversation' });
  }

  const messages = await prisma.message.findMany({
    where: { conversationId: req.params.id },
    include: MESSAGE_INCLUDE,
    orderBy: { createdAt: 'asc' }
  });

  // Mark messages as read and reset unread count for this user
  await prisma.$transaction([
    prisma.message.updateMany({
      where: { conversationId: req.params.id, senderId: { not: req.user.id }, read: false },
      data: { read: true, readAt: new Date() }
    }),
    prisma.conversationUnreadCount.upsert({
      where: { conversationId_userId: { conversationId: req.params.id, userId: req.user.id } },
      update: { count: 0 },
      create: { conversationId: req.params.id, userId: req.user.id, count: 0 }
    })
  ]);

  res.json({ success: true, data: messages.map(serializeMessage) });
}));

// @route   POST /api/v1/messages (create conversation or send first message)
router.post('/', protect, asyncHandler(async (req, res) => {
  const { participantId, listingId, content } = req.body;

  if (!participantId) {
    return res.status(400).json({ success: false, message: 'Participant ID is required' });
  }

  if (await isBlockedPair(req.user.id, participantId)) {
    return res.status(403).json({ success: false, message: 'You cannot message this user' });
  }

  // Check if conversation exists
  const where = {
    AND: [
      { participants: { some: { userId: req.user.id } } },
      { participants: { some: { userId: participantId } } }
    ]
  };
  if (listingId) where.listingId = listingId;

  let conversation = await prisma.conversation.findFirst({ where });

  if (!conversation) {
    conversation = await prisma.conversation.create({
      data: {
        id: crypto.randomUUID(),
        listingId: listingId || null,
        participants: { create: [{ userId: req.user.id }, { userId: participantId }] }
      }
    });
  }

  // If content is provided, also send a message
  if (content) {
    await prisma.$transaction([
      prisma.message.create({
        data: { id: crypto.randomUUID(), conversationId: conversation.id, senderId: req.user.id, content }
      }),
      prisma.conversation.update({
        where: { id: conversation.id },
        data: { lastMessageContent: content, lastMessageSenderId: req.user.id, lastMessageAt: new Date() }
      }),
      prisma.conversationUnreadCount.upsert({
        where: { conversationId_userId: { conversationId: conversation.id, userId: participantId } },
        update: { count: { increment: 1 } },
        create: { conversationId: conversation.id, userId: participantId, count: 1 }
      })
    ]);
  }

  const populated = await prisma.conversation.findUnique({
    where: { id: conversation.id },
    include: { ...CONVERSATION_INCLUDE, unreadCounts: { where: { userId: req.user.id } } }
  });

  res.status(201).json({ success: true, data: serializeConversation(populated, req.user.id) });
}));

// @route   POST /api/v1/messages/:id/messages
router.post('/:id/messages', protect, upload.array('images', 5), asyncHandler(async (req, res) => {
  const { content } = req.body;

  if (!content && !req.files?.length) {
    return res.status(400).json({ success: false, message: 'Message content or an attachment is required' });
  }

  const conversation = await prisma.conversation.findUnique({
    where: { id: req.params.id },
    include: { participants: true }
  });

  if (!conversation) {
    return res.status(404).json({ success: false, message: 'Conversation not found' });
  }

  if (!conversation.participants.some((p) => p.userId === req.user.id)) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }

  const otherParticipant = conversation.participants.find((p) => p.userId !== req.user.id);
  if (otherParticipant && await isBlockedPair(req.user.id, otherParticipant.userId)) {
    return res.status(403).json({ success: false, message: 'You cannot message this user' });
  }

  let attachments = [];
  if (req.files?.length) {
    attachments = await Promise.all(req.files.map(async (file) => {
      try {
        const result = await uploadToCloudinary(file.buffer, { folder: 'message-attachments' });
        return { publicId: result.public_id, url: result.secure_url, type: 'image' };
      } catch (err) {
        const base64 = file.buffer.toString('base64');
        return { publicId: `local_${Date.now()}`, url: `data:${file.mimetype};base64,${base64}`, type: 'image' };
      }
    }));
  }

  const lastMessagePreview = content || (attachments.length ? '📷 Photo' : '');

  const message = await prisma.$transaction(async (tx) => {
    const created = await tx.message.create({
      data: {
        id: crypto.randomUUID(),
        conversationId: req.params.id,
        senderId: req.user.id,
        content: content || '',
        attachments: { create: attachments.map((a) => ({ id: crypto.randomUUID(), ...a })) }
      },
      include: MESSAGE_INCLUDE
    });

    await tx.conversation.update({
      where: { id: req.params.id },
      data: { lastMessageContent: lastMessagePreview, lastMessageSenderId: req.user.id, lastMessageAt: new Date() }
    });

    // Increment unread count for other participants
    for (const p of conversation.participants) {
      if (p.userId !== req.user.id) {
        await tx.conversationUnreadCount.upsert({
          where: { conversationId_userId: { conversationId: req.params.id, userId: p.userId } },
          update: { count: { increment: 1 } },
          create: { conversationId: req.params.id, userId: p.userId, count: 1 }
        });
      }
    }

    return created;
  });

  res.status(201).json({ success: true, data: serializeMessage(message) });
}));

// @route   POST /api/v1/messages/:id/read
router.post('/:id/read', protect, asyncHandler(async (req, res) => {
  const conversation = await prisma.conversation.findUnique({
    where: { id: req.params.id },
    include: { participants: true }
  });

  if (!conversation) {
    return res.status(404).json({ success: false, message: 'Conversation not found' });
  }

  const isParticipant = conversation.participants.some((p) => p.userId === req.user.id);

  if (!isParticipant) {
    return res.status(403).json({ success: false, message: 'Not authorized' });
  }

  await prisma.$transaction([
    prisma.message.updateMany({
      where: { conversationId: req.params.id, senderId: { not: req.user.id }, read: false },
      data: { read: true, readAt: new Date() }
    }),
    prisma.conversationUnreadCount.upsert({
      where: { conversationId_userId: { conversationId: req.params.id, userId: req.user.id } },
      update: { count: 0 },
      create: { conversationId: req.params.id, userId: req.user.id, count: 0 }
    })
  ]);

  res.json({ success: true, message: 'Messages marked as read' });
}));

module.exports = router;
