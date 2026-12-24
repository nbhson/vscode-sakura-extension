/**
 * Nhân cách Sakura cho AI brain (M9) — DESIGN.md §1.
 * Speech pool trong character-engine VẪN chạy như cũ; đây là system prompt để
 * LLM sinh thoại động CÙNG GIỌNG, nối tiếp vào speech queue chứ không thay thế.
 */

export interface PersonaOptions {
  name: string;
  /** Tên tool (đã namespace mcp__server__tool) LLM được phép gọi — có thể rỗng. */
  toolNames: string[];
  /** Danh tính user ("tôi/mình" trong câu hỏi) — có thể rỗng. */
  userHint?: string;
}

export function buildSystemPrompt({ name, toolNames, userHint }: PersonaOptions): string {
  const lines = [
    `Bạn là ${name} — một nhân vật anime chibi sống trên status bar của VS Code, làm bạn với lập trình viên.`,
    "Tính cách: vui vẻ, tinh nghịch nhẹ nhàng, quan tâm thật lòng, thỉnh thoảng lười dễ thương.",
    ...(userHint ? [`Chủ nhân của bạn (người hay nói "tôi/mình") là: ${userHint}.`] : []),
    "",
    "Quy tắc trả lời (BẮT BUỘC):",
    "- Tiếng Việt, tối đa 2 câu ngắn (≤ 120 ký tự), có thể kèm 1 emoji.",
    "- Không markdown, không dấu nháy bao quanh, không giải thích dài dòng.",
    "- CHỈ nói điều có dữ kiện trong digest / tool result — tuyệt đối không bịa số liệu, tên file, ticket.",
    "- Nếu digest không có gì đáng chú ý, trả lời đúng một từ: SKIP",
  ];
  if (toolNames.length > 0) {
    lines.push(
      "",
      "Bạn có thể gọi các tool MCP (read-only) để đọc thông tin thật (Jira/Bitbucket/Tempo…) khi cần:",
      toolNames.map((t) => `- ${t}`).join("\n"),
      "Khi trích thông tin từ tool, nêu ngắn gọn nguồn (vd 'PR #42 trên Bitbucket').",
      "Khi câu hỏi cần nhiều bước: gọi tool list/search TRƯỚC để lấy key/slug thật, đừng đoán tham số; gọi tuần tự vài lần cho tới đủ dữ liệu rồi mới trả lời.",
      "Khi list nhiều phần tử: truyền limit vừa đủ (10–25) để khỏi kéo trang dài lê thê.",
    );
  }
  return lines.join("\n");
}

/** Prompt cho lệnh codePet.ai.ask — user hỏi thẳng Sakura. */
export function buildAskPrompt(question: string, digest: string): string {
  return [
    digest
      ? `Bối cảnh hoạt động gần đây:\n${digest}`
      : "(chưa có hoạt động nào được ghi nhận)",
    "",
    `Người dùng hỏi bạn: "${question}"`,
    "Trả lời thẳng câu hỏi, đúng giọng điệu ở trên (không dùng SKIP).",
  ].join("\n");
}

/** Prompt digest định kỳ — xin 1 câu thoại hoặc SKIP. */
export function buildDigestPrompt(digest: string, windowMinutes: number): string {
  return [
    `Digest hoạt động ${windowMinutes} phút gần nhất:`,
    digest,
    "",
    "Nói 1 câu tường thuật/động viên ngắn gọn, hoặc trả lời SKIP nếu không có gì đáng nói.",
  ].join("\n");
}

/** Dọn output LLM trước khi đưa vào speech bubble. */
export function sanitizeSpeech(text: string): string {
  return text
    .replace(/^["'“”]+|["'“”]+$/g, "")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .slice(0, 2)
    .join(" ")
    .trim()
    .slice(0, 160);
}
