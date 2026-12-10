import type { Metadata } from "next";
import { deleteNewsAction, saveNewsAction } from "@/app/actions/news";
import { AdminHeader, Panel } from "@/components/admin/control";
import { ActionForm, SubmitButton } from "@/components/forms";
import { requireAdmin } from "@/lib/auth";
import { NEWS_TAGS, type NewsPost, listNewsAdmin } from "@/lib/news";

export const metadata: Metadata = { title: "Новости — F16 Control" };
export const dynamic = "force-dynamic";

/** дата-время для поля формы — по Алматы (UTC+5) */
const planned = (iso: string) => Date.parse(iso) > Date.now();
const local = (iso: string) => new Date(Date.parse(iso) + 5 * 3600e3).toISOString().slice(0, 16);

function PostForm({ post }: { post?: NewsPost }) {
  return (
    <ActionForm action={saveNewsAction} className="space-y-3">
      {post && <input type="hidden" name="id" value={post.id} />}
      <div className="flex flex-wrap gap-2">
        <input name="title" required maxLength={160} defaultValue={post?.title} placeholder="Заголовок" aria-label="Заголовок" className="field !h-10 min-w-0 flex-1 text-[15px] font-semibold" />
        <select name="tag" defaultValue={post?.tag ?? "site"} aria-label="Тема" className="field !h-10 w-40 text-[14px]">
          {Object.entries(NEWS_TAGS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input
          type="datetime-local"
          name="published_at"
          defaultValue={post ? local(post.published_at) : ""}
          aria-label="Дата публикации (пусто — сейчас)"
          title="Дата публикации по Алматы; пусто — сейчас, будущая — запись появится в это время"
          className="field !h-10 w-56 text-[14px]"
        />
      </div>
      <textarea
        name="body"
        required
        maxLength={6000}
        rows={post ? 6 : 8}
        defaultValue={post?.body}
        placeholder={"Текст. Пустая строка — новый абзац, строки с «• » — список."}
        aria-label="Текст"
        className="field w-full !py-2.5 text-[14px] leading-relaxed"
      />
      <input
        name="images"
        defaultValue={post?.images?.join(" ")}
        placeholder="Скриншоты: ссылки через пробел (https://… или /news/файл.jpg)"
        aria-label="Скриншоты"
        className="field !h-10 w-full text-[14px]"
      />
      <SubmitButton size="sm">{post ? "Сохранить" : "Опубликовать"}</SubmitButton>
    </ActionForm>
  );
}

/** Пульт → «Новости»: лента «Что нового» (/news) */
export default async function AdminNewsPage() {
  await requireAdmin("/admin/news");
  const posts = await listNewsAdmin();
  return (
    <div className="space-y-6">
      <AdminHeader title="Новости" description="Лента «Что нового» на сайте: что сделали и что поменялось. Видят все, в том числе без входа." />
      <Panel title="Новая запись">
        <PostForm />
      </Panel>
      {posts.map((p) => (
        <Panel key={p.id} title={`${NEWS_TAGS[p.tag] ?? p.tag} · ${new Date(p.published_at).toLocaleString("ru-RU", { timeZone: "Asia/Almaty", dateStyle: "medium", timeStyle: "short" })}${planned(p.published_at) ? " · запланировано" : ""}`}>
          <PostForm post={p} />
          <ActionForm action={deleteNewsAction} className="mt-2">
            <input type="hidden" name="id" value={p.id} />
            <SubmitButton size="sm" variant="ghost" className="text-fg-3 hover:text-danger" confirm={`Удалить «${p.title}»?`}>
              Удалить
            </SubmitButton>
          </ActionForm>
        </Panel>
      ))}
    </div>
  );
}
