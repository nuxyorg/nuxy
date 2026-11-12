export interface ChatMessageProps {
  sender: 'user' | 'assistant'
  content: string
  className?: string
}
export interface ChatListProps {
  messages: ChatMessageProps[]
  className?: string
}
