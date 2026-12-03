const prisma = require('../config/prisma');

// True if either participant has blocked the other — checked before a
// conversation/message can be created, see docs/redesign/06-messages.md.
const isBlockedPair = async (userIdA, userIdB) => {
  const block = await prisma.userBlock.findFirst({
    where: {
      OR: [
        { blockerId: userIdA, blockedId: userIdB },
        { blockerId: userIdB, blockedId: userIdA }
      ]
    }
  });
  return !!block;
};

const CONVERSATION_INCLUDE = {
  participants: { include: { user: { select: { id: true, fullName: true, avatarUrl: true } } } },
  listing: { select: { id: true, title: true, images: { orderBy: { order: 'asc' } } } },
  lastMessageSender: { select: { id: true, fullName: true } }
};

const MESSAGE_INCLUDE = {
  sender: { select: { id: true, fullName: true, avatarUrl: true } },
  attachments: true
};

const serializeConversation = (conv, viewerId) => ({
  id: conv.id,
  participants: conv.participants.map((p) => p.user),
  listing: conv.listing,
  lastMessage: (conv.lastMessageContent != null || conv.lastMessageAt != null) ? {
    content: conv.lastMessageContent,
    sender: conv.lastMessageSender,
    createdAt: conv.lastMessageAt
  } : undefined,
  unreadCount: conv.unreadCounts ? (conv.unreadCounts[0]?.count || 0) : undefined,
  createdAt: conv.createdAt,
  updatedAt: conv.updatedAt
});

const serializeMessage = (m) => ({
  id: m.id,
  conversation: m.conversationId,
  sender: m.sender,
  content: m.content,
  read: m.read,
  readAt: m.readAt,
  attachments: m.attachments,
  createdAt: m.createdAt,
  updatedAt: m.updatedAt
});

module.exports = {
  isBlockedPair,
  CONVERSATION_INCLUDE,
  MESSAGE_INCLUDE,
  serializeConversation,
  serializeMessage
};
