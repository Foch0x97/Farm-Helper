<script setup lang="ts">
import { computed, onMounted, ref, shallowRef } from 'vue'
import api, { getApiErrorMessage } from '@/api'
import SettingsSectionHeader from '@/components/settings/SettingsSectionHeader.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseSwitch from '@/components/ui/BaseSwitch.vue'
import { useToastStore } from '@/stores/toast'

const rows = ref<any[]>([])
const loading = shallowRef(false)
const testing = shallowRef(false)
const ready = shallowRef(false)
const error = shallowRef('')

const labels: Record<string, string> = {
  qqbot: 'QQ 机器人（官方）',
  pushplus: 'PushPlus',
  serverchan: 'Server 酱',
  bark: 'Bark',
  telegram: 'Telegram',
  wecombot: '企业微信机器人',
  dingtalk: '钉钉',
  feishu: '飞书',
}

const available = Object.entries(labels).map(([value, label]) => ({ value, label }))

const enabledCount = computed(() => rows.value.filter(row => row.enabled).length)
const summaryBadge = computed(() => {
  if (enabledCount.value > 0)
    return { text: `已启用 ${enabledCount.value} 个`, tone: 'active' as const }
  if (rows.value.length > 0)
    return { text: `已添加 ${rows.value.length} 个（未启用）`, tone: 'idle' as const }
  return { text: '未配置', tone: 'empty' as const }
})

const canAddChannel = computed(() => rows.value.length < available.length)

function addChannel() {
  if (!ready.value || loading.value || !canAddChannel.value)
    return
  const nextChannel = available.find(o => !rows.value.some(r => r.channel === o.value))?.value
  if (!nextChannel)
    return
  rows.value.push({ channel: nextChannel, enabled: true, qrImages: false, token: '', endpoint: '', secret: '' })
}

function removeChannel(index: number) {
  rows.value.splice(index, 1)
}

function channelOptions(index: number) {
  return available.map(o => ({
    ...o,
    disabled: rows.value.some((r, i) => i !== index && r.channel === o.value),
  }))
}

async function load() {
  try {
    const r = await api.get('/api/user/notifications/channels')
    if (!r.data.ok)
      throw new Error(r.data.error)
    rows.value = r.data.data.map((row: any) => ({ ...row, token: '', endpoint: '', secret: '' }))
    ready.value = true
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
}

async function save() {
  if (!ready.value || loading.value)
    return
  loading.value = true
  error.value = ''
  try {
    const r = await api.patch('/api/user/notifications/channels', { channels: rows.value })
    if (!r.data.ok)
      throw new Error(r.data.error)
    await load()
    useToastStore().success('个人推送渠道已保存')
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
  finally {
    loading.value = false
  }
}

const hasSavedEnabledChannel = computed(() => rows.value.some(row => row.enabled && row.configured))

async function testChannels() {
  if (!ready.value || loading.value || testing.value || !hasSavedEnabledChannel.value)
    return
  testing.value = true
  error.value = ''
  try {
    const r = await api.post('/api/user/notifications/channels/test', undefined, { skipErrorToast: true } as any)
    if (!r.data?.ok)
      throw new Error(r.data?.error || '测试发送失败')
    useToastStore().success(r.data.message || '测试消息已发送')
  }
  catch (e) {
    error.value = getApiErrorMessage(e)
  }
  finally {
    testing.value = false
  }
}

onMounted(load)
</script>

<template>
  <section class="feature-surface personal-channels" aria-label="我的推送渠道">
    <SettingsSectionHeader title="我的推送渠道" icon="i-carbon-send">
      <span
        class="channel-badge"
        :class="`channel-badge--${summaryBadge.tone}`"
      >
        {{ summaryBadge.text }}
      </span>
      <BaseButton
        v-if="canAddChannel"
        size="sm"
        variant="secondary"
        :disabled="!ready || loading"
        @click="addChannel"
      >
        <span class="i-carbon-add mr-1" aria-hidden="true" />
        添加渠道
      </BaseButton>
      <BaseButton
        size="sm"
        variant="secondary"
        :loading="testing"
        :disabled="!ready || loading || !hasSavedEnabledChannel"
        @click="testChannels"
      >
        测试渠道
      </BaseButton>
      <BaseButton
        size="sm"
        variant="primary"
        :loading="loading"
        :disabled="!ready || testing"
        @click="save"
      >
        保存渠道
      </BaseButton>
    </SettingsSectionHeader>

    <p v-if="error" role="alert" class="feature-error">
      {{ error }}
    </p>

    <div v-if="rows.length > 0" class="personal-channels__list">
      <article v-for="(row, index) in rows" :key="`${row.channel}-${index}`" class="channel-card">
        <div class="channel-card__top">
          <div class="channel-card__select">
            <BaseSelect
              v-model="row.channel"
              label="推送渠道"
              :options="channelOptions(index)"
            />
          </div>
          <div class="channel-card__toggles">
            <BaseSwitch v-model="row.enabled" label="启用" />
            <BaseButton
              variant="ghost"
              size="sm"
              class="channel-card__remove"
              @click="removeChannel(index)"
            >
              移除
            </BaseButton>
          </div>
        </div>

        <div
          class="channel-card__fields"
          :class="{
            'channel-card__fields--dual': ['dingtalk', 'feishu', 'qqbot'].includes(row.channel),
          }"
        >
          <template v-if="row.channel === 'qqbot'">
            <BaseInput
              v-model="row.token"
              type="text"
              label="机器人 AppID"
              :placeholder="row.configured ? '已配置，留空保留' : 'QQ 开放平台机器人 AppID'"
              autocomplete="off"
            />
            <BaseInput
              v-model="row.secret"
              type="password"
              label="AppSecret"
              :placeholder="row.hasSecret ? '已配置，留空保留' : 'QQ 开放平台机器人密钥'"
              autocomplete="off"
            />
            <BaseInput
              v-model="row.endpoint"
              type="text"
              label="目标接收 ID"
              :placeholder="row.configured ? '已配置，留空保留' : '私聊填 openid，群聊填 group:群openid'"
              autocomplete="off"
              class="channel-card__field-wide"
            />
          </template>
          <template v-else>
            <BaseInput
              v-if="['dingtalk', 'wecombot', 'feishu'].includes(row.channel)"
              v-model="row.endpoint"
              type="password"
              label="Webhook 地址"
              :placeholder="row.configured ? '已配置，留空保留' : '服务商 HTTPS 地址…'"
              autocomplete="off"
            />
            <BaseInput
              v-else
              v-model="row.token"
              type="password"
              label="Token"
              :placeholder="row.configured ? '已配置，留空保留' : '填写个人 Token…'"
              autocomplete="off"
            />
            <BaseInput
              v-if="['dingtalk', 'feishu'].includes(row.channel)"
              v-model="row.secret"
              type="password"
              label="签名密钥（可选）"
              placeholder="开启加签时填写…"
              autocomplete="off"
            />
          </template>
        </div>

        <div v-if="['telegram', 'wecombot'].includes(row.channel)" class="channel-card__extra">
          <BaseSwitch v-model="row.qrImages" label="直接推送重新登录二维码图片" />
        </div>
      </article>
    </div>

    <button
      v-else
      type="button"
      class="channel-empty"
      :disabled="!ready || loading"
      @click="addChannel"
    >
      暂未配置推送渠道，点击添加个人推送渠道
    </button>
  </section>
</template>

<style scoped>
.personal-channels {
  gap: 0;
}

.personal-channels :deep(.settings-section-header) {
  margin-bottom: 14px;
}

.channel-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  line-height: 16px;
}

.channel-badge--active {
  background: color-mix(in srgb, var(--ui-primary) 14%, transparent);
  color: var(--ui-primary);
}

.channel-badge--idle {
  background: color-mix(in srgb, #d97706 14%, transparent);
  color: #b45309;
}

:global(.dark) .channel-badge--idle {
  color: #fbbf24;
}

.channel-badge--empty {
  background: color-mix(in srgb, var(--ui-surface-strong) 75%, transparent);
  color: var(--ui-muted);
}

.personal-channels__list {
  display: grid;
  gap: 10px;
}

.channel-card {
  display: grid;
  gap: 12px;
  padding: 14px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--ui-surface-strong) 42%, transparent);
  min-width: 0;
}

.channel-card__top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
}

.channel-card__select {
  flex: 1 1 190px;
  max-width: 240px;
  min-width: 0;
}

.channel-card__toggles {
  display: flex;
  align-items: center;
  gap: 14px;
  min-height: 40px;
}

.channel-card__toggles :deep(.base-switch) {
  gap: 8px;
}

.channel-card__remove {
  color: var(--ui-muted);
}

.channel-card__remove:hover {
  color: var(--ui-danger);
}

.channel-card__fields {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}

.channel-card__fields--dual {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.channel-card__field-wide {
  grid-column: 1 / -1;
}

.channel-card__extra {
  padding-top: 2px;
}

.channel-card__extra :deep(.base-switch) {
  width: fit-content;
  max-width: 100%;
  gap: 10px;
}

.channel-empty {
  width: 100%;
  padding: 20px 14px;
  border: 1px dashed var(--ui-border);
  border-radius: var(--ui-radius-control);
  color: var(--ui-muted);
  font-size: 12.5px;
  text-align: center;
  background: color-mix(in srgb, var(--ui-surface-strong) 36%, transparent);
  transition:
    border-color 0.15s ease,
    color 0.15s ease;
}

.channel-empty:hover:not(:disabled) {
  border-color: var(--ui-primary);
  color: var(--ui-primary);
}

.channel-empty:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

@media (max-width: 639px) {
  .channel-card {
    padding: 12px;
  }

  .channel-card__select {
    max-width: none;
    flex-basis: 100%;
  }

  .channel-card__toggles {
    width: 100%;
    justify-content: space-between;
    min-height: 36px;
  }

  .channel-card__fields--dual {
    grid-template-columns: minmax(0, 1fr);
  }

  .channel-card__extra :deep(.base-switch) {
    width: 100%;
    flex-direction: row-reverse;
    justify-content: space-between;
  }
}
</style>
