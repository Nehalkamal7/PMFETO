export interface ConnectorCatalogItem {
  id: string;
  /** Canonical backend provider key stored in public.connectors.provider */
  provider: string;
  name: string;
  category: 'pull' | 'push' | 'hybrid' | 'file';
  descriptionEn: string;
  descriptionAr: string;
  guideEn?: string;
  guideAr?: string;
  supportsPull: boolean;
  supportsWebhook: boolean;
  supportsFileUpload: boolean;
  fields: Array<{
    key: string;
    labelEn: string;
    labelAr: string;
    type: 'text' | 'password' | 'url' | 'textarea' | 'select';
    placeholder?: string;
    required?: boolean;
    advanced?: boolean;
    options?: Array<{ value: string; label: string }>;
  }>;
}

export const CONNECTOR_CATALOG: ConnectorCatalogItem[] = [
  {
    id: 'odoo',
    provider: 'odoo',
    name: 'Odoo',
    category: 'hybrid',
    descriptionEn: 'Ingest project.task records via JSON-RPC or XML-RPC.',
    descriptionAr: 'استيراد مهام project.task عبر JSON-RPC أو XML-RPC.',
    guideEn: 'Paste any Odoo link from your browser — paths like /odoo/action-192 are stripped automatically. For API Key: Avatar → My Profile → Account Security → New API Key.',
    guideAr: 'الصق أي رابط من المتصفح عادي — بنشيل /odoo/action-192 لوحدنا. ولعمل API Key: صورتك ← ملفي الشخصي ← أمان الحساب ← New API Key.',
    supportsPull: true,
    supportsWebhook: true,
    supportsFileUpload: false,
    fields: [
      { key: 'url', labelEn: 'Odoo Link', labelAr: 'رابط Odoo', type: 'url', placeholder: 'https://e.aait.sa', required: true },
      { key: 'email', labelEn: 'Email', labelAr: 'الإيميل', type: 'text', placeholder: 'you@company.com', required: true },
      { key: 'api_key', labelEn: 'Password (or API Key)', labelAr: 'الباسورد (أو API Key)', type: 'password', required: true },
      { key: 'db', labelEn: 'Database name (only if server asks)', labelAr: 'اسم قاعدة البيانات (اختياري)', type: 'text', placeholder: 'prod_db', advanced: true },
      {
        key: 'protocol',
        labelEn: 'Protocol',
        labelAr: 'البروتوكول',
        type: 'select',
        advanced: true,
        options: [
          { value: 'jsonrpc', label: 'JSON-RPC' },
          { value: 'xmlrpc', label: 'XML-RPC' },
        ],
      },
    ],
  },
  {
    id: 'notion',
    provider: 'notion',
    name: 'Notion',
    category: 'hybrid',
    descriptionEn: 'Sync Notion databases and pages via REST API.',
    descriptionAr: 'مزامنة قواعد بيانات وصفحات Notion عبر واجهة REST API.',
    guideEn: 'Create an integration at notion.so/my-integrations, copy the token (ntn_...), then share your database with it.',
    guideAr: 'اعمل Integration من notion.so/my-integrations، انسخ التوكن (ntn_...)، واعمّل Share لقاعدة البيانات معاه.',
    supportsPull: true,
    supportsWebhook: true,
    supportsFileUpload: false,
    fields: [
      { key: 'api_key', labelEn: 'Internal Integration Token', labelAr: 'رمز التكامل الداخلي', type: 'password', placeholder: 'ntn_...', required: true },
      { key: 'database_id', labelEn: 'Database ID', labelAr: 'معرّف قاعدة البيانات', type: 'text', placeholder: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', required: true },
    ],
  },
  {
    id: 'clickup',
    provider: 'clickup',
    name: 'ClickUp',
    category: 'hybrid',
    descriptionEn: 'Pull workspaces, spaces, and lists from ClickUp API v2.',
    descriptionAr: 'جلب مساحات العمل والقوائم من ClickUp API v2.',
    supportsPull: true,
    supportsWebhook: true,
    supportsFileUpload: false,
    fields: [
      { key: 'api_token', labelEn: 'Personal API Token', labelAr: 'رمز API الشخصي', type: 'password', placeholder: 'pk_...', required: true },
      { key: 'list_id', labelEn: 'List ID', labelAr: 'معرّف القائمة (List ID)', type: 'text', placeholder: '901234567', required: true },
    ],
  },
  {
    id: 'jira',
    provider: 'jira',
    name: 'Jira',
    category: 'hybrid',
    descriptionEn: 'Sync Jira Cloud or Server issues via REST API v3.',
    descriptionAr: 'مزامنة مهام Jira Cloud أو Server عبر REST API v3.',
    guideEn: 'Generate a token at id.atlassian.com/manage-profile/security/api-tokens and use your Atlassian login email.',
    guideAr: 'طلّع API Token من id.atlassian.com/manage-profile/security/api-tokens واكتب إيميل حسابك في Atlassian.',
    supportsPull: true,
    supportsWebhook: true,
    supportsFileUpload: false,
    fields: [
      { key: 'base_url', labelEn: 'Jira Site URL', labelAr: 'رابط موقع Jira', type: 'url', placeholder: 'https://team.atlassian.net', required: true },
      { key: 'email', labelEn: 'Account Email', labelAr: 'البريد الإلكتروني', type: 'text', placeholder: 'you@company.com', required: true },
      { key: 'api_token', labelEn: 'API Token', labelAr: 'رمز API', type: 'password', required: true },
      { key: 'project_key', labelEn: 'Project Key (optional)', labelAr: 'مفتاح المشروع (اختياري)', type: 'text', placeholder: 'ENG', advanced: true },
    ],
  },
  {
    id: 'google_sheets',
    provider: 'google_sheets',
    name: 'Google Sheets',
    category: 'pull',
    descriptionEn: 'Sync rows from a public CSV URL or Sheets API v4.',
    descriptionAr: 'مزامنة الصفوف عبر رابط CSV عام أو Google Sheets API v4.',
    supportsPull: true,
    supportsWebhook: false,
    supportsFileUpload: false,
    fields: [
      { key: 'csv_url', labelEn: 'Public Sheet or CSV URL', labelAr: 'رابط الجدول العام أو CSV', type: 'url', placeholder: 'https://docs.google.com/spreadsheets/d/...' },
      { key: 'sheet_id', labelEn: 'Sheet ID (for API v4)', labelAr: 'معرّف الجدول (لـ API v4)', type: 'text', advanced: true },
      { key: 'api_key', labelEn: 'Google API Key (optional)', labelAr: 'مفتاح Google API (اختياري)', type: 'password', advanced: true },
    ],
  },
  {
    id: 'excel_csv',
    provider: 'excel_csv',
    name: 'Excel / CSV',
    category: 'file',
    descriptionEn: 'Upload .xlsx or .csv files with smart column mapping.',
    descriptionAr: 'رفع ملفات .xlsx أو .csv مع ربط تلقائي للأعمدة.',
    guideEn: 'Fastest way to import tasks from Odoo or any tool: export Excel/CSV and upload it directly — no API keys needed.',
    guideAr: 'أسهل طريقة فورية بدون API: صدّر المهام Excel أو CSV من Odoo أو أي برنامج وارفع الملف هنا مباشرة.',
    supportsPull: false,
    supportsWebhook: false,
    supportsFileUpload: true,
    fields: [
      { key: 'sheet_name', labelEn: 'Sheet name (optional)', labelAr: 'اسم الورقة (اختياري)', type: 'text', placeholder: 'Sheet1', advanced: true },
      { key: 'column_mapping_json', labelEn: 'Column Mapping JSON (optional)', labelAr: 'خريطة الأعمدة JSON (اختياري)', type: 'textarea', placeholder: '{"title":"Task","status":"State","priority":"Urgency"}', advanced: true },
    ],
  },
  {
    id: 'slack',
    provider: 'slack_discord',
    name: 'Slack',
    category: 'push',
    descriptionEn: 'Capture Slack messages & slash commands via webhooks.',
    descriptionAr: 'التقاط رسائل وأوامر Slack عبر Webhooks.',
    supportsPull: false,
    supportsWebhook: true,
    supportsFileUpload: false,
    fields: [
      { key: 'webhook_url', labelEn: 'Outgoing Webhook URL (optional)', labelAr: 'رابط Webhook الصادر (اختياري)', type: 'url', placeholder: 'https://hooks.slack.com/services/...' },
      { key: 'webhook_secret', labelEn: 'Shared Webhook Secret', labelAr: 'مفتاح التحقق السري', type: 'password', advanced: true },
    ],
  },
  {
    id: 'discord',
    provider: 'slack_discord',
    name: 'Discord',
    category: 'push',
    descriptionEn: 'Capture Discord bot messages & send outgoing alerts.',
    descriptionAr: 'التقاط رسائل بوت Discord وإرسال التنبيهات.',
    supportsPull: false,
    supportsWebhook: true,
    supportsFileUpload: false,
    fields: [
      { key: 'webhook_url', labelEn: 'Discord Webhook URL (optional)', labelAr: 'رابط Discord Webhook (اختياري)', type: 'url', placeholder: 'https://discord.com/api/webhooks/...' },
      { key: 'webhook_secret', labelEn: 'Shared Webhook Secret', labelAr: 'مفتاح التحقق السري', type: 'password', advanced: true },
    ],
  },
  {
    id: 'whatsapp_bridge',
    provider: 'whatsapp_bridge',
    name: 'WhatsApp Bridge',
    category: 'push',
    descriptionEn: 'Free webhook bridge for browser extensions or external bots.',
    descriptionAr: 'جسر Webhook مجاني لإضافات المتصفح أو البوتات الخارجية.',
    supportsPull: false,
    supportsWebhook: true,
    supportsFileUpload: false,
    fields: [
      { key: 'webhook_secret', labelEn: 'X-Bridge-Secret', labelAr: 'مفتاح X-Bridge-Secret', type: 'password', placeholder: 'strong-random-secret' },
    ],
  },
  {
    id: 'custom_webhook',
    provider: 'custom_webhook',
    name: 'Custom Webhook',
    category: 'hybrid',
    descriptionEn: 'Connect any tool via dot-notation JSON mapping.',
    descriptionAr: 'ربط أي أداة عبر مطابقة حقول JSON.',
    supportsPull: true,
    supportsWebhook: true,
    supportsFileUpload: false,
    fields: [
      { key: 'source_name', labelEn: 'Custom Source Label', labelAr: 'اسم المصدر المخصص', type: 'text', placeholder: 'linear_internal' },
      { key: 'items_path', labelEn: 'Items Array Path (optional)', labelAr: 'مسار قائمة العناصر (اختياري)', type: 'text', placeholder: 'data.items', advanced: true },
      { key: 'pull_url', labelEn: 'Optional Pull URL', labelAr: 'رابط الجلب الاختياري', type: 'url', placeholder: 'https://api.example.com/tasks' },
      { key: 'webhook_secret', labelEn: 'Webhook Secret', labelAr: 'المفتاح السري', type: 'password', advanced: true },
      { key: 'field_mapping_json', labelEn: 'Field Mapping JSON', labelAr: 'خريطة الحقول JSON', type: 'textarea', placeholder: '{"title":"data.title","status":"state","external_id":"id"}', advanced: true },
    ],
  },
];

export const SOURCE_DISPLAY_LABELS: Record<string, string> = {
  manual: 'Manual',
  odoo: 'Odoo',
  notion: 'Notion',
  clickup: 'ClickUp',
  jira: 'Jira',
  google_sheets: 'Sheets',
  sheets: 'Sheets',
  excel_csv: 'Excel',
  excel: 'Excel',
  csv: 'CSV',
  slack: 'Slack',
  discord: 'Discord',
  slack_discord: 'Slack/Discord',
  whatsapp_bridge: 'WhatsApp',
  whatsapp: 'WhatsApp',
  custom_webhook: 'Webhook',
};

export function getSourceLabel(platform: string): string {
  const key = (platform || 'manual').toLowerCase();
  return SOURCE_DISPLAY_LABELS[key] ?? platform;
}

/** Simple numeric semver compare: returns true when `latest` > `current`. */
export function isNewerVersion(latest: string | null | undefined, current: string): boolean {
  if (!latest) return false;
  const parse = (v: string) =>
    v
      .trim()
      .replace(/^v/i, '')
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const a = parse(latest);
  const b = parse(current);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av > bv) return true;
    if (av < bv) return false;
  }
  return false;
}
