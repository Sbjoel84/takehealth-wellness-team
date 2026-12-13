import { apiRequest } from "./api";

export interface ChatMessage {
  id: string;
  fromStaff: boolean;
  content: string;
  readAt: string | null;
  createdAt: string;
}

/** A client the team can write to. Each client has one conversation with the team. */
export interface ChatClient {
  id: string;
  name: string;
  email: string;
  patient: { id: string; phone: string | null; serviceType: string | null } | null;
}

export interface Conversation extends ChatClient {
  lastMessage: Pick<ChatMessage, "content" | "fromStaff" | "createdAt"> | null;
  unread: number;
}

/** For staff. */
export const messagingService = {
  conversations: (search: string) =>
    apiRequest<{ data: Conversation[] }>(
      `/api/messaging/conversations${search ? `?search=${encodeURIComponent(search)}` : ""}`
    ),
  messages: (clientId: string) =>
    apiRequest<{ client: ChatClient; data: ChatMessage[] }>(`/api/messaging/conversations/${clientId}/messages`),
  send: (clientId: string, content: string) =>
    apiRequest<ChatMessage>(`/api/messaging/conversations/${clientId}/messages`, "POST", { content }),
};

/** For a signed-in client: their own conversation with the team. */
export const myMessagingService = {
  messages: () => apiRequest<{ data: ChatMessage[] }>("/api/me/messages"),
  send: (content: string) => apiRequest<ChatMessage>("/api/me/messages", "POST", { content }),
};

export default messagingService;
