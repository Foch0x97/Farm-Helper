/**
 * 推送消息富文本卡片格式化（纯文本 / Markdown / HTML 三格式）
 */
const { formatSystemDateTime24 } = require('../utils/utils');

export interface PushCard {
    title: string;
    text: string;
    markdown: string;
    html: string;
}

type ParsedLine
    = { kind: 'section'; label: string }
    | { kind: 'kv'; key: string; value: string }
    | { kind: 'bullet'; text: string }
    | { kind: 'text'; text: string };

function escapeHtml(value: string): string {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function parseContentLines(content: string): ParsedLine[] {
    const rawLines = String(content || '')
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

    return rawLines.map((line): ParsedLine => {
        const secMatch = line.match(/^【([^】]{1,40})】$/);
        if (secMatch) {
            return { kind: 'section', label: secMatch[1].trim() };
        }
        const bulletMatch = line.match(/^[-*•·]\s+(.+)$/);
        if (bulletMatch) {
            return { kind: 'bullet', text: bulletMatch[1].trim() };
        }
        const kvMatch = line.match(/^([^：:]{1,24})[：:]\s*(.+)$/);
        if (kvMatch && !/^https?$/i.test(kvMatch[1].trim())) {
            return { kind: 'kv', key: kvMatch[1].trim(), value: kvMatch[2].trim() };
        }
        return { kind: 'text', text: line };
    });
}

function resolveTone(title: string): { accent: string; softBg: string; badge: string } {
    if (/下线|失效|断开|异常|告警|失败/.test(title)) {
        return { accent: '#c2410c', softBg: '#fff7ed', badge: '状态提醒' };
    }
    if (/收支|流水|金币|点券|钻石/.test(title)) {
        return { accent: '#047857', softBg: '#ecfdf5', badge: '收支流水' };
    }
    if (/日报|汇总|巡查/.test(title)) {
        return { accent: '#0f766e', softBg: '#f0fdfa', badge: '运行播报' };
    }
    return { accent: '#15803d', softBg: '#f0fdf4', badge: '农场通知' };
}

export function buildPushCard(titleInput: string, contentInput: string, now = Date.now()): PushCard {
    const title = String(titleInput || '经典农场助手通知').trim();
    const content = String(contentInput || '').replace(/\r\n/g, '\n').trim();
    const timestamp = formatSystemDateTime24(now);
    const parsed = parseContentLines(content);
    const tone = resolveTone(title);

    const text = content ? `${title}\n${content}` : title;

    const mdParts: string[] = [`### ${title}`];
    for (const line of parsed) {
        if (line.kind === 'section') {
            mdParts.push('', `**${line.label}**`);
        } else if (line.kind === 'kv') {
            mdParts.push(`- **${line.key}**：${line.value}`);
        } else if (line.kind === 'bullet') {
            mdParts.push(`- ${line.text}`);
        } else {
            mdParts.push(line.text);
        }
    }
    mdParts.push('', `> 经典农场助手 · ${timestamp}`);
    const markdown = mdParts.join('\n').replace(/\n{3,}/g, '\n\n').trim();

    const htmlRows: string[] = [];
    for (const line of parsed) {
        if (line.kind === 'section') {
            htmlRows.push(
                `<div style="margin:14px 0 6px;padding-bottom:4px;border-bottom:1px solid #e5e7eb;font-size:13px;font-weight:600;color:${tone.accent};">${escapeHtml(line.label)}</div>`,
            );
        } else if (line.kind === 'kv') {
            htmlRows.push(
                `<div style="display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:4px 0;font-size:13px;line-height:1.55;">`
                + `<span style="color:#6b7280;flex-shrink:0;">${escapeHtml(line.key)}</span>`
                + `<span style="color:#111827;font-weight:500;text-align:right;font-variant-numeric:tabular-nums;word-break:break-word;">${escapeHtml(line.value)}</span>`
                + `</div>`,
            );
        } else if (line.kind === 'bullet') {
            htmlRows.push(
                `<div style="padding:3px 0 3px 12px;position:relative;font-size:13px;line-height:1.55;color:#1f2937;font-variant-numeric:tabular-nums;">`
                + `<span style="position:absolute;left:0;color:${tone.accent};">•</span>${escapeHtml(line.text)}`
                + `</div>`,
            );
        } else {
            htmlRows.push(
                `<p style="margin:6px 0;font-size:13px;line-height:1.6;color:#1f2937;word-break:break-word;">${escapeHtml(line.text)}</p>`,
            );
        }
    }

    const html = [
        `<div style="max-width:520px;margin:0 auto;border:1px solid #e5e7eb;border-radius:14px;overflow:hidden;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;">`,
        `<div style="padding:14px 18px;background:${tone.softBg};border-bottom:1px solid #e5e7eb;">`,
        `<div style="font-size:11px;font-weight:600;color:${tone.accent};letter-spacing:0.02em;margin-bottom:4px;">${escapeHtml(tone.badge)}</div>`,
        `<div style="font-size:16px;font-weight:700;color:#111827;line-height:1.35;">${escapeHtml(title)}</div>`,
        `</div>`,
        `<div style="padding:14px 18px;">${htmlRows.join('')}</div>`,
        `<div style="padding:10px 18px;background:#f9fafb;border-top:1px solid #f3f4f6;font-size:11px;color:#6b7280;display:flex;justify-content:space-between;align-items:center;">`,
        `<span>经典农场助手</span>`,
        `<span style="font-variant-numeric:tabular-nums;">${escapeHtml(timestamp)}</span>`,
        `</div>`,
        `</div>`,
    ].join('');

    return { title, text, markdown, html };
}

export function buildSamplePushCard(kind: 'event' | 'ledger' | 'offline' = 'event', now = Date.now()): PushCard {
    if (kind === 'ledger') {
        return buildPushCard(
            '收支流水汇总 测试',
            [
                '【收支汇总】',
                '金币：+18,650 / -2,400（净变动 +16,250）',
                '点券：+35',
                '金券：+1,280',
                '【最近明细（共 3 笔）】',
                '- 10:12 农场 · 出售果实：+18,650 金币',
                '- 10:13 农场 · 购买种子：-2,400 金币',
                '- 10:14 牧场 · 出售牧场产物：+1,280 金券、+35 点券',
            ].join('\n'),
            now,
        );
    }
    if (kind === 'offline') {
        return buildPushCard(
            '测试 · 下线提醒',
            [
                '【连接状态】',
                '账号：测试',
                '原因：登录会话已断开，请在面板确认重连状态',
                '建议：如使用扫码授权，可在通知中心或账号管理重新扫码',
            ].join('\n'),
            now,
        );
    }
    return buildPushCard(
        '神秘商人到货提醒 测试',
        [
            '【本次刷新】',
            '账号：测试',
            '状态：神秘商人已抵达农场',
            '【自动采购预览】',
            '- 有机化肥包 ×2（消耗 80 点券）',
            '- 稀有活动种子 ×5（消耗 4,500 金币）',
        ].join('\n'),
        now,
    );
}
