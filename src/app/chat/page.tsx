import { permanentRedirect } from "next/navigation";

/** Общий чат сайта убран: старые ссылки ведут на главную */
export default function ChatPage() {
  permanentRedirect("/");
}
