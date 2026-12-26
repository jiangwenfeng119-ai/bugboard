/**
 * 环境卡的类型与常量（可在客户端组件和服务端共用）。
 * 不引入数据库或 Node 模块。
 */
export type EnvironmentKind = "dev" | "test" | "prod" | "other";

export type ProjectEnvironment = {
  id: number;
  project_id: number;
  name: string;
  kind: EnvironmentKind;
  url: string;
  how_to_verify: string;
  notes: string;
  owner: string;
  position: number;
  is_default: number;
  created_at: string;
  updated_at: string;
};

export const ENVIRONMENT_KINDS: EnvironmentKind[] = ["dev", "test", "prod", "other"];

export const ENVIRONMENT_KIND_LABEL: Record<EnvironmentKind, string> = {
  dev: "开发环境",
  test: "测试环境",
  prod: "生产环境",
  other: "其他",
};

export const ENVIRONMENT_CARDS_MAX = 20;
