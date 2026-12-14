export type PendingNote = {
  operationId: string;
  coupleId: string;
  content: string;
  excerpt: string;
  createdAt: string;
  state: 'PENDING' | 'SENDING';
};
