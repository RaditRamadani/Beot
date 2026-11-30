// Kontrak tipe pusat untuk seluruh modul Beot.

export type ExternalMode = 'ask' | 'trust';
export type PermissionMode = 'ask' | 'allow' | 'deny';
export type ShellEnvMode = 'clean' | 'full';
export type TrustDecision = 'yes' | 'no';

export interface Config {
  base_url: string;
  api_key: string;
  model: string;
  persona: string;
  owner: string;
  theme: string;
  stream_timeout: number;
  write_confirm: boolean;
  external: ExternalMode;
  shell: PermissionMode;
  shell_env: ShellEnvMode;
  project_trust: Record<string, TrustDecision>;
  web: PermissionMode;
  update_check: boolean;
  thinking: boolean;
}

export interface Persona {
  nama: string;
  deskripsi?: string;
  suhu: number;
  system_prompt: string;
  file?: string;
}

export interface Skill {
  nama: string;
  deskripsi: string;
  isi: string;
  file: string;
}

export interface CommandItem {
  cmd: string;
  hint?: string;
  desc: string;
}

export interface DocInfo {
  nama: string;
  path: string;
  text: string;
  truncated: boolean;
  bytes: number;
  kind: string;
}

export interface ImageAttachment {
  type: 'image';
  mime: string;
  name: string;
  data: string;
  bytes: number;
}

export interface DocAttachment {
  type: 'doc';
  name: string;
  kind?: string;
  text: string;
  bytes: number;
  truncated: boolean;
}

export type Attachment = ImageAttachment | DocAttachment;

export interface ClipboardText {
  type: 'text';
  text: string;
}

export interface ClipboardError {
  type: 'error';
  message: string;
}

export type ClipboardResult = Attachment | ClipboardText | ClipboardError;

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export type MessageContent = string | ContentPart[] | null;

export interface ToolCall {
  id: string;
  type: 'function' | string;
  function: {
    name: string;
    arguments: string;
  };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: MessageContent;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolDefinition {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface UsageInfo {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
}

export interface ToolResult {
  content?: string;
  error?: string;
  refused?: boolean;
  note?: string;
  skill?: string;
  todos?: TodoItem[];
}

export type TodoStatus = 'pending' | 'in_progress' | 'completed';

export interface TodoItem {
  content: string;
  status: TodoStatus;
}

export interface DiffLine {
  type: ' ' | '+' | '-';
  text: string;
  oldNo?: number | null;
  newNo?: number | null;
  gap?: boolean;
}

export interface DiffResult {
  added: number;
  removed: number;
  truncated: boolean;
  lines: DiffLine[];
}

export interface ProviderInfo {
  id: string;
  nama: string;
  base_url: string;
  catatan: string;
  keyless: boolean;
  models: string[];
}

export interface SelectItem {
  label?: string;
  cmd?: string;
  hint?: string;
  desc?: string;
  value?: string;
  cur?: boolean;
}

export interface InfoRow {
  text?: string;
  right?: string;
  style?: ((s: string) => string) | null;
}

export interface StatusBar {
  left: string;
  right: string;
}

export interface ToolSummary {
  name: string;
  ok: boolean;
}

export interface LastRequestStats {
  total: number;
  prompt: number | null;
  completion: number | null;
  estimated: boolean;
  reported: string | null;
  cost?: number | null;
}

export interface AppState {
  cfg: Config;
  personas: Persona[];
  persona: Persona | null;
  skill: Skill | null;
  file: DocInfo | null;
  history: ChatMessage[];
  tokens: number;
  last: LastRequestStats;
  session: { requests: number; tokens: number; cost: number };
  liveModels: { url: string | null; time: number; models: string[] };
  cwd: string;
  extraDirs: string[];
  busy: boolean;
  sessionFile: string | null;
  autoCompacted: boolean;
  projectTrusted: boolean;
  updateLatest: string | null;
  silent: boolean;
  headless: boolean;
  lastTools: ToolSummary[];
  lastError: Error | null;
}
