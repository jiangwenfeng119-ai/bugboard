import type Database from "better-sqlite3";

const PHRASES: [string, string][] = [
  ["源码镜像", "项目代码"],
  ["**手册** 就是这一页", "**产品** 就是这一页"],
  ["手册 就是这一页", "产品 就是这一页"],
  ["手册四节", "产品页四节"],
  ["四节手册", "产品页四节"],
  ["知识条目与手册", "知识条目与产品正文"],
  ["编辑手册与成员", "编辑产品页与成员"],
  ["改手册和成员", "改产品页和成员"],
  ["直接编辑手册与成员", "直接编辑产品页与成员"],
  ["可改本项目状态与手册", "可改本项目状态"],
  ["手册 usage/boundaries", "产品页 usage/boundaries"],
  ["先读本手册", "先读本产品页"],
  ["不要写这一份手册", "不要写这一份产品页"],
  ["提交和手册里", "提交和产品页里"],
  ["提交/手册里", "提交/产品页里"],
  ["改了手册或问单", "改了产品页或问单"],
  ["手册没有正文", "产品页没有正文"],
  ["入口以手册为准", "入口以产品页为准"],
  ["自动追加到手册", "自动追加到产品页"],
  ["打开手册，", "打开产品页，"],
  [
    "登录后打开 **项目**，点项目名进入 **报障**。页顶可以切换项目。分区是：报障、走查、汇总、手册、成员（账号管理员才有）、变更。",
    "登录后打开 **项目**，点项目名进入 **工作**。页顶可以切换项目。分区是：工作、报障、测试、走查、汇总、产品、变更；账号管理员另有成员。",
  ],
  [
    "在 **报障** 里点 **新建报障**。上面的 **问问项目助理** 可以不填，下面可以直接建单。",
    "在 **工作** 或 **报障** 里点 **新建报障**。上面的 **问问项目助理** 可以不填，下面可以直接建单。",
  ],
];

const TITLES: [string, string][] = [
  ["产品中心：环境卡、知识条目与手册", "产品中心：环境卡、知识条目与产品正文"],
  ["产品中心四节手册和知识条目分别谁来写？", "产品页四节和知识条目分别谁来写？"],
];

function rewrite(text: string) {
  let next = text;
  for (const [from, to] of PHRASES) {
    if (next.includes(from)) next = next.split(from).join(to);
  }
  return next;
}

function rewriteTitle(text: string) {
  for (const [from, to] of TITLES) {
    if (text === from) return to;
  }
  const next = rewrite(text);
  if (next === "产品中心产品页四节和知识条目分别谁来写？") {
    return "产品页四节和知识条目分别谁来写？";
  }
  return next;
}

export function refreshStoredProductCopy(db: Database.Database, now: string) {
  const books = db
    .prepare("SELECT project_id, usage, boundaries, release_notes FROM project_handbooks")
    .all() as {
    project_id: number;
    usage: string;
    boundaries: string;
    release_notes: string;
  }[];
  const updateBook = db.prepare(
    `UPDATE project_handbooks
     SET usage = ?, boundaries = ?, release_notes = ?, updated_at = ?
     WHERE project_id = ?`
  );
  for (const row of books) {
    const usage = rewrite(row.usage);
    const boundaries = rewrite(row.boundaries);
    const releaseNotes = rewrite(row.release_notes);
    if (
      usage !== row.usage ||
      boundaries !== row.boundaries ||
      releaseNotes !== row.release_notes
    ) {
      updateBook.run(usage, boundaries, releaseNotes, now, row.project_id);
    }
  }

  const knowledge = db
    .prepare("SELECT id, title, body FROM project_knowledge")
    .all() as { id: number; title: string; body: string }[];
  const updateKnowledge = db.prepare(
    "UPDATE project_knowledge SET title = ?, body = ?, updated_at = ? WHERE id = ?"
  );
  for (const row of knowledge) {
    const title = rewriteTitle(row.title);
    const body = rewrite(row.body);
    if (title !== row.title || body !== row.body) {
      updateKnowledge.run(title, body, now, row.id);
    }
  }
}
