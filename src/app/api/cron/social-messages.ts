export type Participant = { id: string; name?: string };
export type SocialMessage = { message: string; created_time: string; from?: Participant };
export type ConversationList = {
  data?: Array<{ id: string; updated_time: string; participants?: { data?: Participant[] } }>;
};
