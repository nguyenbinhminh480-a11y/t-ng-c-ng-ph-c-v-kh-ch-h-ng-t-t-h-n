// Tiện ích DOM giả lập tối giản dùng chung cho bộ kiểm thử giao diện tests/ui-*.test.js.

/** Tạm gán globalThis.document trong phạm vi một bài kiểm và tự hoàn nguyên khi kết thúc.
 * @param {Record<string, unknown>} els
 * @param {(page: { activeElement: unknown, getElementById: (id: string) => unknown }) => unknown} run */
export async function withPage(els, run) {
  const was = globalThis.document;
  globalThis.document = { activeElement: null, getElementById: id => els[id] };
  try {
    await run(globalThis.document);
  } finally {
    globalThis.document = was;
  }
}
