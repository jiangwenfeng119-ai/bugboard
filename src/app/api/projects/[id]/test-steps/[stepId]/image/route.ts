import { NextRequest, NextResponse } from "next/server";
import { json, withAuth } from "@/lib/http";
import {
  clearTestStepImage,
  readTestStepImage,
  saveTestStepImage,
} from "@/lib/test-handbook";
import { uploadResponseHeaders } from "@/lib/uploads";

export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; stepId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, stepId } = await ctx.params;
    const file = readTestStepImage(identity, Number(id), Number(stepId));
    return new NextResponse(file.buffer, {
      headers: uploadResponseHeaders(file.filename, file.buffer.length),
    });
  });
}

export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; stepId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, stepId } = await ctx.params;
    const form = await req.formData();
    const item = form.get("file");
    if (!(item instanceof File)) throw new Error("不支持的文件类型：(无扩展名)");
    saveTestStepImage(identity, Number(id), Number(stepId), {
      filename: item.name,
      buffer: Buffer.from(await item.arrayBuffer()),
    });
    return json({ ok: true });
  });
}

export async function DELETE(
  req: NextRequest,
  ctx: { params: Promise<{ id: string; stepId: string }> }
) {
  return withAuth(req, async (identity) => {
    const { id, stepId } = await ctx.params;
    clearTestStepImage(identity, Number(id), Number(stepId));
    return json({ ok: true });
  });
}
