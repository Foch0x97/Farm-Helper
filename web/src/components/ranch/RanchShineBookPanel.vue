<script setup lang="ts">
import { NButton } from 'naive-ui/es/button'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import RanchGate from '@/components/ranch/RanchGate.vue'
import { useRanchActions, useRanchLoader } from '@/components/ranch/ranch-shared'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useRanchStore } from '@/stores/ranch'

interface Shade { name: string, count: number | null, tier: number, score: number }
interface Entry { id: number, name: string, image: string, incomplete: boolean, colors: Shade[] }
interface Book { level: number, progress: number, nextProgress: number, claimable: boolean, entries: Entry[] }
const tiers = ['微光', '流光', '耀光', '璀璨', '极曜']
const { state, loading } = storeToRefs(useRanchStore())
const { refresh } = useRanchLoader('shine-book')
const { request, disabled } = useRanchActions()
const book = computed<Book | null>(() => state.value?.shineBook ?? null)
</script>

<template>
  <RanchGate @retry="refresh">
    <EmptyState v-if="!book" title="五色图鉴在牧场 26 级开放" icon="i-carbon-locked" />
    <div v-else class="personal-panel">
      <section class="album-card album-summary">
        <div>
          <h2>五色图鉴</h2>
          <p>等级 {{ book.level }} · 积分 {{ book.progress }}<template v-if="book.nextProgress"> / {{ book.nextProgress }}</template></p>
        </div>
        <div class="album-actions">
          <NButton size="small" secondary :loading="loading" :disabled="disabled" @click="refresh">
            刷新
          </NButton>
          <NButton size="small" type="primary" :disabled="disabled || !book.claimable" @click="request('claimIllustrated', { kind: 'shine' })">
            领取等级奖励
          </NButton>
        </div>
      </section>
      <EmptyState v-if="!book.entries.length" title="暂无五色收录记录" icon="i-carbon-book" />
      <section v-for="animal in book.entries" v-else :key="animal.id" class="album-card">
        <header class="album-heading">
          <img v-if="animal.image" :src="animal.image" alt="" width="36" height="36">
          <span v-else class="i-carbon-gem" aria-hidden="true" />
          <div>
            <h3>{{ animal.name }}</h3>
            <p v-if="animal.incomplete">部分颜色数量未返回</p>
          </div>
        </header>
        <dl class="album-shades">
          <div v-for="shade in animal.colors" :key="shade.name">
            <dt>{{ shade.name }}</dt>
            <dd>{{ shade.count === null ? '—' : `收录 ${shade.count}` }}</dd>
            <dd v-if="shade.tier">{{ tiers[shade.tier - 1] }}<template v-if="shade.score"> · {{ shade.score }}</template></dd>
          </div>
        </dl>
      </section>
    </div>
  </RanchGate>
</template>

<style scoped>
.album-card {
  padding: var(--ui-card-padding, 20px);
  border: 1px solid var(--ui-border);
  border-radius: var(--ui-radius-card);
  background: var(--ui-surface);
}
.album-summary, .album-actions, .album-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}
.album-summary { justify-content: space-between; }
.album-card h2, .album-card h3 { margin: 0; font-size: 16px; }
.album-card p { margin: 4px 0 0; color: var(--ui-muted); font-size: 13px; }
.album-heading img { flex: none; object-fit: contain; }
.album-shades {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(104px, 100%), 1fr));
  gap: 8px;
  margin: 12px 0 0;
}
.album-shades div { padding: 8px 10px; border-radius: var(--ui-radius-control); background: var(--ui-surface-soft); }
.album-shades dd { margin: 3px 0 0; color: var(--ui-muted); font-size: 13px; }
</style>
