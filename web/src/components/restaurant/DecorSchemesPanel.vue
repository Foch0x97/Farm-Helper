<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import api, { getApiErrorMessage } from '@/api'
import DecorSchemePreviewModal, { type PreviewSchemeData } from '@/components/restaurant/DecorSchemePreviewModal.vue'
import RestaurantSchemeCanvas from '@/components/restaurant/RestaurantSchemeCanvas.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import BaseInput from '@/components/ui/BaseInput.vue'
import BaseModal from '@/components/ui/BaseModal.vue'
import BaseSelect from '@/components/ui/BaseSelect.vue'
import BaseTextarea from '@/components/ui/BaseTextarea.vue'
import EmptyState from '@/components/ui/EmptyState.vue'
import { useRestaurantStore } from '@/stores/restaurant'
import { useStatusStore } from '@/stores/status'
import { useToastStore } from '@/stores/toast'

const props = defineProps<{
  accountId: string
  roomWidth: number
  roomHeight: number
  currentLayoutPayload?: { width: number, height: number, items: any[] } | null
}>()

const emit = defineEmits<{
  (e: 'scheme-changed', payload: { type: string, id: string, title: string }): void
}>()

const toast = useToastStore()
const restaurantStore = useRestaurantStore()
const statusStore = useStatusStore()
const route = useRoute()
const router = useRouter()

const subView = ref<'mine' | 'plaza'>(route.query.sub === 'workshop' ? 'plaza' : 'mine')
const loadingState = ref(false)
const loadingPlaza = ref(false)
const stateError = ref('')
const actionBusy = ref(false)
let syncRefreshTimer: ReturnType<typeof setTimeout> | undefined

const hubState = ref<{
  hubAvailable: boolean
  hubError: string
  selected: { type: string, id: string, title: string, width: number, height: number }
  myScheme: any | null
  personalSchemes: any[]
  curated: any[]
  favorites: any[]
  submissions: any[]
}>({
  hubAvailable: true,
  hubError: '',
  selected: { type: 'mine', id: 'mine', title: '默认方案', width: 0, height: 0 },
  myScheme: null,
  personalSchemes: [],
  curated: [],
  favorites: [],
  submissions: [],
})

const plazaItems = ref<any[]>([])
const plazaTotal = ref(0)
const plazaPage = ref(1)
const PLAZA_PAGE_SIZE = 12
const plazaQuery = ref('')
const plazaSort = ref('hot')
const plazaSize = ref('')
const plazaTag = ref('')
const plazaFitOnly = ref(false)
let plazaSearchTimer: ReturnType<typeof setTimeout> | undefined

type MineGroup = 'all' | 'custom' | 'curated' | 'favorites' | 'submissions'
const mineGroup = ref<MineGroup>('all')
const mineQuery = ref('')
const MINE_FOLD_LIMIT = 8
const expandedMineGroups = ref<Record<string, boolean>>({})

const previewOpen = ref(false)
const previewScheme = ref<PreviewSchemeData | null>(null)

const personalModalOpen = ref(false)
const editingPersonalId = ref('')
const personalForm = ref({
  title: '',
  note: '',
})
const personalDraftPayload = ref<{ width: number, height: number, items: any[] } | null>(null)

const publishOpen = ref(false)
const reviseTargetId = ref('')
const publishForm = ref({
  sourceSchemeId: 'mine',
  title: '',
  authorName: '',
  summary: '',
  styleCategory: 'efficiency',
  tags: [] as string[],
})

const reportOpen = ref(false)
const reportTarget = ref<PreviewSchemeData | null>(null)
const reportReason = ref('')

const sortOptions = [
  { label: '综合人气', value: 'hot' },
  { label: '收藏最多', value: 'favorites' },
  { label: '使用人数最多', value: 'usages' },
  { label: '装修分最高', value: 'score' },
  { label: '送菜最快', value: 'speed' },
  { label: '最新发布', value: 'latest' },
]

const sizeOptions = [
  { label: '全部尺寸', value: '' },
  { label: '12×12', value: '12x12' },
  { label: '14×14', value: '14x14' },
  { label: '15×15', value: '15x15' },
  { label: '16×16', value: '16x16' },
  { label: '18×18', value: '18x18' },
  { label: '20×20', value: '20x20' },
  { label: '22×22', value: '22x22' },
]

const styleOptions = [
  { label: '效率翻台', value: 'efficiency' },
  { label: '新手起步', value: 'starter' },
  { label: '冲分高档', value: 'score' },
  { label: '颜值视差', value: 'aesthetic' },
]

const publishSourceOptions = computed(() => {
  const opts = [{ label: hubState.value.myScheme?.title || '默认方案', value: 'mine' }]
  for (const p of hubState.value.personalSchemes || []) {
    opts.push({ label: p.title, value: p.id })
  }
  return opts
})

const tagChoices = ['圈养秒取', '效率', '新手', '满客', '冲2档', '冲3档', '冲4档', '假两层', '颜值', '零氪', '双廊']

const authHeaders = computed(() => ({ 'x-account-id': props.accountId }))

const defaultSchemeVisual = computed(() => {
  const saved = hubState.value.myScheme
  if (saved?.payload?.items?.length) {
    return {
      width: saved.width,
      height: saved.height,
      tableCount: saved.tableCount || 0,
      stoveCount: saved.stoveCount || 0,
      decorScore: saved.decorScore || 0,
      items: saved.payload.items,
      title: saved.title || '默认方案',
    }
  }
  const cur = props.currentLayoutPayload
  if (cur?.items?.length) {
    return {
      width: cur.width || props.roomWidth || 12,
      height: cur.height || props.roomHeight || 12,
      tableCount: cur.items.filter(i => Number(i.itemId) === 18010001).length,
      stoveCount: cur.items.filter(i => Number(i.itemId) === 18020001).length,
      decorScore: 0,
      items: cur.items,
      title: '默认方案',
    }
  }
  return {
    width: props.roomWidth || 12,
    height: props.roomHeight || 12,
    tableCount: 0,
    stoveCount: 0,
    decorScore: 0,
    items: [],
    title: '默认方案',
  }
})

function styleBadge(style?: string) {
  if (style === 'score')
    return '冲分'
  if (style === 'aesthetic')
    return '颜值'
  if (style === 'starter')
    return '新手'
  return '效率'
}

function isSelected(type: string, id: string) {
  return hubState.value.selected.type === type && hubState.value.selected.id === id
}

async function fetchState(silent = false) {
  if (!props.accountId)
    return
  if (syncRefreshTimer) {
    clearTimeout(syncRefreshTimer)
    syncRefreshTimer = undefined
  }
  if (!silent) {
    loadingState.value = true
    stateError.value = ''
  }
  try {
    const res = await api.get('/api/restaurant/decor-hub/state', {
      headers: authHeaders.value,
      skipErrorToast: silent,
    })
    if (res.data?.ok && res.data?.data) {
      hubState.value = {
        ...res.data.data,
        personalSchemes: Array.isArray(res.data.data.personalSchemes) ? res.data.data.personalSchemes : [],
      }
      emit('scheme-changed', hubState.value.selected)
      if (!silent && res.data.data.cloudSyncing) {
        syncRefreshTimer = setTimeout(() => {
          void fetchState(true)
        }, 2200)
      }
    }
    else if (!silent && !hubState.value.curated.length) {
      stateError.value = res.data?.error || '读取装修方案失败'
    }
  }
  catch (e) {
    if (!silent) {
      const msg = getApiErrorMessage(e, '读取装修方案状态失败')
      if (!hubState.value.curated.length)
        stateError.value = msg
      toast.error(msg)
    }
  }
  finally {
    if (!silent)
      loadingState.value = false
  }
}

const plazaTotalPages = computed(() => Math.max(1, Math.ceil(plazaTotal.value / PLAZA_PAGE_SIZE)))

function matchMineQuery(q: string, fields: Array<string | undefined | null | string[]>) {
  if (!q)
    return true
  const hay = fields.flatMap(f => (Array.isArray(f) ? f : [f || ''])).join(' ').toLowerCase()
  return hay.includes(q)
}

const mineQueryLower = computed(() => mineQuery.value.trim().toLowerCase())

const filteredPersonalSchemes = computed(() =>
  (hubState.value.personalSchemes || []).filter((p: any) =>
    matchMineQuery(mineQueryLower.value, [p.title, p.note]),
  ),
)
const showDefaultSchemeCard = computed(() =>
  matchMineQuery(mineQueryLower.value, [defaultSchemeVisual.value.title, '默认']),
)
const customTotalCount = computed(() => (showDefaultSchemeCard.value ? 1 : 0) + filteredPersonalSchemes.value.length)

const filteredCuratedSchemes = computed(() =>
  (hubState.value.curated || []).filter((s: any) =>
    matchMineQuery(mineQueryLower.value, [s.title, s.summary, s.stageLabel, s.tags]),
  ),
)
const filteredFavorites = computed(() =>
  (hubState.value.favorites || []).filter((f: any) =>
    matchMineQuery(mineQueryLower.value, [f.title, f.authorName, f.tags]),
  ),
)
const filteredSubmissions = computed(() =>
  (hubState.value.submissions || []).filter((s: any) =>
    matchMineQuery(mineQueryLower.value, [s.title, s.summary, s.tags]),
  ),
)

function visibleGroupSlice<T>(groupKey: string, list: T[]): T[] {
  if (mineGroup.value !== 'all' || expandedMineGroups.value[groupKey] || list.length <= MINE_FOLD_LIMIT)
    return list
  return list.slice(0, MINE_FOLD_LIMIT)
}

function toggleGroupExpand(groupKey: string) {
  expandedMineGroups.value = {
    ...expandedMineGroups.value,
    [groupKey]: !expandedMineGroups.value[groupKey],
  }
}

const showCustomSection = computed(() => mineGroup.value === 'all' || mineGroup.value === 'custom')
const showCuratedSection = computed(() => mineGroup.value === 'all' || mineGroup.value === 'curated')
const showFavoritesSection = computed(() => mineGroup.value === 'all' || mineGroup.value === 'favorites')
const showSubmissionsSection = computed(() => mineGroup.value === 'all' || mineGroup.value === 'submissions')

async function fetchPlaza(force = false) {
  if (!props.accountId)
    return
  loadingPlaza.value = true
  try {
    const params: Record<string, string> = {
      sort: plazaSort.value,
      page: String(plazaPage.value),
      pageSize: String(PLAZA_PAGE_SIZE),
    }
    if (force)
      params.force = '1'
    if (plazaQuery.value.trim())
      params.q = plazaQuery.value.trim()
    if (plazaSize.value)
      params.size = plazaSize.value
    if (plazaTag.value)
      params.tag = plazaTag.value
    if (plazaFitOnly.value) {
      params.maxWidth = String(Math.max(12, props.roomWidth || 12))
      params.maxHeight = String(Math.max(12, props.roomHeight || 12))
    }
    const res = await api.get('/api/restaurant/decor-hub/plaza', {
      params,
      headers: authHeaders.value,
      timeout: 20000,
      skipErrorToast: true,
    })
    if (res.data?.ok && res.data?.data) {
      plazaItems.value = res.data.data.items || []
      plazaTotal.value = Number(res.data.data.total || 0)
    }
    else if (force || !plazaItems.value.length) {
      toast.warning(res.data?.error || '暂时无法加载创意工坊')
    }
  }
  catch (e) {
    if (force || !plazaItems.value.length)
      toast.warning(getApiErrorMessage(e, '创意工坊云端连接较慢，请稍后重试'))
  }
  finally {
    loadingPlaza.value = false
  }
}

watch(() => props.accountId, () => {
  void fetchState()
  void fetchPlaza()
})

watch(() => route.query.sub, (sub) => {
  if (sub === 'workshop' && subView.value !== 'plaza')
    subView.value = 'plaza'
})

watch(subView, (v) => {
  if (v === 'plaza' && !plazaItems.value.length)
    void fetchPlaza()
  if (v === 'mine' && route.query.sub === 'workshop')
    void router.replace({ query: { ...route.query, sub: undefined } })
})

watch([plazaSort, plazaSize, plazaTag, plazaFitOnly], () => {
  plazaPage.value = 1
  if (subView.value === 'plaza')
    void fetchPlaza()
})

watch(plazaQuery, () => {
  if (plazaSearchTimer)
    clearTimeout(plazaSearchTimer)
  plazaSearchTimer = setTimeout(() => {
    plazaPage.value = 1
    if (subView.value === 'plaza')
      void fetchPlaza()
  }, 150)
})

watch(plazaPage, () => {
  if (subView.value === 'plaza')
    void fetchPlaza()
})

onMounted(() => {
  void fetchState()
  void fetchPlaza()
})

onBeforeUnmount(() => {
  if (syncRefreshTimer) {
    clearTimeout(syncRefreshTimer)
    syncRefreshTimer = undefined
  }
  if (plazaSearchTimer) {
    clearTimeout(plazaSearchTimer)
    plazaSearchTimer = undefined
  }
})

function openDefaultPreview() {
  const v = defaultSchemeVisual.value
  if (!v.items.length) {
    toast.warning('当前暂无可预览的房间布局')
    return
  }
  previewScheme.value = {
    id: 'mine',
    source: 'mine',
    title: v.title,
    styleCategory: 'custom',
    width: v.width,
    height: v.height,
    tableCount: v.tableCount,
    stoveCount: v.stoveCount,
    decorScore: v.decorScore,
    items: v.items,
  }
  previewOpen.value = true
}

function openCustomPersonalPreview(p: any) {
  previewScheme.value = {
    id: p.id,
    source: 'mine',
    title: p.title,
    note: p.note,
    styleCategory: 'custom',
    width: p.width,
    height: p.height,
    tableCount: p.tableCount,
    stoveCount: p.stoveCount,
    decorScore: p.decorScore,
    items: p.payload?.items || [],
  }
  previewOpen.value = true
}

function openCuratedPreview(s: any) {
  previewScheme.value = {
    id: s.id,
    source: 'curated',
    title: s.title,
    summary: s.summary,
    stageLabel: s.stageLabel,
    styleCategory: s.styleCategory,
    tags: s.tags || [],
    width: s.width,
    height: s.height,
    tableCount: s.tableCount,
    stoveCount: s.stoveCount,
    decorScore: s.decorScore,
    avgWaiterSteps: s.avgWaiterSteps,
    items: s.items || [],
  }
  previewOpen.value = true
}

function openPlazaPreview(item: any) {
  previewScheme.value = {
    id: item.id,
    source: 'plaza',
    title: item.title,
    summary: item.summary,
    authorName: item.authorName,
    styleCategory: item.styleCategory,
    tags: item.tags || [],
    width: item.width,
    height: item.height,
    tableCount: item.tableCount,
    stoveCount: item.stoveCount,
    decorScore: item.decorScore,
    avgWaiterSteps: item.avgWaiterSteps,
    favoriteCount: item.favoriteCount,
    usageCount: item.usageCount,
    favorited: item.favorited,
    isMine: item.isMine,
    previewSvg: item.previewSvg,
    renderTiles: item.renderTiles,
  }
  previewOpen.value = true
}

function openCreatePersonal(payload?: { width: number, height: number, items: any[] } | null) {
  editingPersonalId.value = ''
  personalForm.value = { title: '', note: '' }
  personalDraftPayload.value = payload || props.currentLayoutPayload || hubState.value.myScheme?.payload || { width: props.roomWidth || 12, height: props.roomHeight || 12, items: [] }
  personalModalOpen.value = true
}

function openEditPersonal(p: any) {
  editingPersonalId.value = p.id
  personalForm.value = { title: p.title || '', note: p.note || '' }
  personalDraftPayload.value = p.payload || null
  personalModalOpen.value = true
}

async function submitPersonalScheme() {
  const title = personalForm.value.title.trim()
  if (!title) {
    toast.warning('请填写方案名称')
    return
  }
  actionBusy.value = true
  try {
    const res = await api.post('/api/restaurant/decor-hub/personal-schemes', {
      schemeId: editingPersonalId.value || undefined,
      title,
      note: personalForm.value.note.trim().slice(0, 60),
      payload: personalDraftPayload.value || undefined,
    }, { headers: authHeaders.value })
    if (!res.data?.ok) {
      toast.error(res.data?.error || '保存方案失败')
      return
    }
    toast.success(editingPersonalId.value ? '已更新自建方案' : '已添加自建方案')
    personalModalOpen.value = false
    await fetchState(true)
  }
  catch (e) {
    toast.error(getApiErrorMessage(e, '保存方案失败'))
  }
  finally {
    actionBusy.value = false
  }
}

async function handleDeletePersonal(p: any) {
  if (typeof window !== 'undefined' && !window.confirm(`确定删除自建方案「${p.title}」吗？`))
    return
  actionBusy.value = true
  try {
    const res = await api.delete(`/api/restaurant/decor-hub/personal-schemes/${encodeURIComponent(p.id)}`, {
      headers: authHeaders.value,
    })
    if (!res.data?.ok) {
      toast.error(res.data?.error || '删除失败')
      return
    }
    toast.success('已删除自建方案')
    await fetchState(true)
  }
  catch (e) {
    toast.error(getApiErrorMessage(e, '删除失败'))
  }
  finally {
    actionBusy.value = false
  }
}

async function applyCurrentSchemeToRoom(schemeTitle?: string) {
  const title = schemeTitle || hubState.value.selected.title || '当前方案'
  if (!props.accountId || !statusStore.currentAccountConnected) {
    toast.success(`已设为当前方案：${title}（账号上线后可自动或手动应用到房间）`)
    return
  }
  const applyRes = await restaurantStore.runAction(props.accountId, 'applySelectedScheme', {}, ['build', 'overview'])
  if (!applyRes.ok) {
    toast.warning(`已设为当前方案：${title}（自动应用失败：${applyRes.error || '请稍后重试'}）`)
    return
  }
  const data = applyRes.data || {}
  const moved = Number(data.movedCount || 0)
  const placed = Number(data.placedCount || 0)
  const removed = Number(data.removedCount || 0)
  const deferred = Number(data.deferredCount || 0)
  if (moved > 0 || placed > 0 || removed > 0) {
    const parts: string[] = []
    if (moved > 0)
      parts.push(`调整 ${moved} 件`)
    if (placed > 0)
      parts.push(`补摆 ${placed} 件`)
    if (removed > 0)
      parts.push(`收纳 ${removed} 件`)
    const tail = deferred > 0 ? `，另有 ${deferred} 件待扩建或解锁后自动补摆` : ''
    toast.success(`已切换并应用「${title}」：${parts.join('、')}${tail}`)
  }
  else {
    toast.info(`已设为当前方案：${title}（${data.message || '当前房间已匹配，待解锁或扩建后自动补摆'}）`)
  }
}

async function handleSelectScheme(sc: PreviewSchemeData) {
  actionBusy.value = true
  try {
    if (sc.source === 'plaza') {
      const res = await api.post(`/api/restaurant/decor-hub/plaza/${encodeURIComponent(sc.id)}/use`, {}, { headers: authHeaders.value })
      if (!res.data?.ok) {
        toast.error(res.data?.error || '采用失败')
        return
      }
    }
    else {
      const res = await api.post('/api/restaurant/decor-hub/select', { type: sc.source, id: sc.id }, { headers: authHeaders.value })
      if (!res.data?.ok) {
        toast.error(res.data?.error || '切换失败')
        return
      }
    }
    previewOpen.value = false
    await fetchState(true)
    await applyCurrentSchemeToRoom(sc.title)
  }
  catch (e) {
    toast.error(getApiErrorMessage(e, '切换方案失败'))
  }
  finally {
    actionBusy.value = false
  }
}

async function handleManualApplySelected() {
  if (actionBusy.value || !props.accountId)
    return
  actionBusy.value = true
  try {
    await applyCurrentSchemeToRoom(hubState.value.selected.title)
  }
  finally {
    actionBusy.value = false
  }
}

async function handleToggleFavorite(sc: PreviewSchemeData) {
  if (sc.source !== 'plaza')
    return
  const row = plazaItems.value.find(i => i.id === sc.id)
  const prevFav = Boolean(row?.favorited ?? sc.favorited)
  const prevCount = Number(row?.favoriteCount ?? sc.favoriteCount ?? 0)
  const nextFav = !prevFav
  const nextCount = Math.max(0, prevCount + (nextFav ? 1 : -1))
  // 乐观更新：0ms 立即反馈
  if (row) {
    row.favorited = nextFav
    row.favoriteCount = nextCount
  }
  if (previewScheme.value?.id === sc.id) {
    previewScheme.value.favorited = nextFav
    previewScheme.value.favoriteCount = nextCount
  }
  try {
    const res = await api.post(
      `/api/restaurant/decor-hub/plaza/${encodeURIComponent(sc.id)}/favorite`,
      { summary: { ...sc, previewSvg: sc.previewSvg || '' } },
      { headers: authHeaders.value },
    )
    if (!res.data?.ok) {
      if (row) {
        row.favorited = prevFav
        row.favoriteCount = prevCount
      }
      if (previewScheme.value?.id === sc.id) {
        previewScheme.value.favorited = prevFav
        previewScheme.value.favoriteCount = prevCount
      }
      toast.error(res.data?.error || '收藏失败')
      return
    }
    const { favorited, favoriteCount } = res.data.data || {}
    if (row) {
      row.favorited = favorited
      row.favoriteCount = favoriteCount
    }
    if (previewScheme.value?.id === sc.id) {
      previewScheme.value.favorited = favorited
      previewScheme.value.favoriteCount = favoriteCount
    }
    toast.success(favorited ? '已收藏' : '已取消收藏')
    void fetchState(true)
  }
  catch (e) {
    if (row) {
      row.favorited = prevFav
      row.favoriteCount = prevCount
    }
    if (previewScheme.value?.id === sc.id) {
      previewScheme.value.favorited = prevFav
      previewScheme.value.favoriteCount = prevCount
    }
    toast.error(getApiErrorMessage(e, '收藏失败'))
  }
}

function openPublishModal(revise?: any) {
  if (revise) {
    reviseTargetId.value = revise.id
    publishForm.value = {
      sourceSchemeId: 'mine',
      title: revise.title || '',
      authorName: revise.authorName || '',
      summary: revise.summary || '',
      styleCategory: revise.styleCategory || 'efficiency',
      tags: Array.isArray(revise.tags) ? [...revise.tags] : [],
    }
  }
  else {
    reviseTargetId.value = ''
    publishForm.value = {
      sourceSchemeId: 'mine',
      title: '',
      authorName: '',
      summary: '',
      styleCategory: 'efficiency',
      tags: [],
    }
  }
  publishOpen.value = true
}

function togglePublishTag(t: string) {
  const arr = publishForm.value.tags
  const idx = arr.indexOf(t)
  if (idx >= 0)
    arr.splice(idx, 1)
  else if (arr.length < 4)
    arr.push(t)
}

async function submitPublish() {
  actionBusy.value = true
  try {
    const headers = authHeaders.value
    if (reviseTargetId.value) {
      const res = await api.put(`/api/restaurant/decor-hub/plaza/${encodeURIComponent(reviseTargetId.value)}`, {
        title: publishForm.value.title,
        summary: publishForm.value.summary,
        styleCategory: publishForm.value.styleCategory,
        tags: publishForm.value.tags,
      }, { headers })
      if (!res.data?.ok) {
        toast.error(res.data?.error || '修订失败')
        return
      }
      toast.success('修订版已发布')
    }
    else {
      const res = await api.post('/api/restaurant/decor-hub/plaza', {
        sourceSchemeId: publishForm.value.sourceSchemeId,
        title: publishForm.value.title,
        authorName: publishForm.value.authorName,
        summary: publishForm.value.summary,
        styleCategory: publishForm.value.styleCategory,
        tags: publishForm.value.tags,
      }, { headers })
      if (!res.data?.ok) {
        toast.error(res.data?.error || '发布失败')
        return
      }
      toast.success('已发布到创意工坊')
    }
    publishOpen.value = false
    await fetchState(true)
    if (subView.value === 'plaza')
      await fetchPlaza(true)
  }
  catch (e) {
    toast.error(getApiErrorMessage(e, '发布失败'))
  }
  finally {
    actionBusy.value = false
  }
}

async function handleWithdraw(sub: any) {
  if (typeof window !== 'undefined' && !window.confirm(`确定撤回下架方案「${sub.title}」吗？`))
    return
  actionBusy.value = true
  try {
    const res = await api.delete(`/api/restaurant/decor-hub/plaza/${encodeURIComponent(sub.id)}`, { headers: authHeaders.value })
    if (!res.data?.ok) {
      toast.error(res.data?.error || '撤回失败')
      return
    }
    toast.success('已撤回下架')
    await fetchState(true)
    if (subView.value === 'plaza')
      await fetchPlaza(true)
  }
  catch (e) {
    toast.error(getApiErrorMessage(e, '撤回失败'))
  }
  finally {
    actionBusy.value = false
  }
}

function openReport(sc: PreviewSchemeData) {
  reportTarget.value = sc
  reportReason.value = ''
  reportOpen.value = true
}

async function submitReport() {
  if (!reportTarget.value)
    return
  actionBusy.value = true
  try {
    const res = await api.post(
      `/api/restaurant/decor-hub/plaza/${encodeURIComponent(reportTarget.value.id)}/report`,
      { reason: reportReason.value },
      { headers: authHeaders.value },
    )
    if (!res.data?.ok) {
      toast.error(res.data?.error || '举报失败')
      return
    }
    toast.success(res.data.data?.autoHidden ? '举报已收到，该方案已自动隐藏核查' : '举报已收到')
    reportOpen.value = false
    previewOpen.value = false
    await fetchPlaza(true)
  }
  catch (e) {
    toast.error(getApiErrorMessage(e, '举报失败'))
  }
  finally {
    actionBusy.value = false
  }
}

defineExpose({
  openCreatePersonal,
  openPublishModal,
  switchSubView: (view: 'mine' | 'plaza') => { subView.value = view },
  refreshState: fetchState,
})
</script>

<template>
  <div class="dh-root">
    <!-- 顶部子视图切换 -->
    <div class="dh-header">
      <div v-liquid-pill="'999px'" class="segmented-pill" role="tablist">
        <button type="button" :class="{ 'is-active': subView === 'mine' }" @click="subView = 'mine'">
          我的方案
        </button>
        <button type="button" :class="{ 'is-active': subView === 'plaza' }" @click="subView = 'plaza'">
          创意工坊
        </button>
      </div>
      <div class="dh-current-bar">
        <span class="dh-muted">当前：</span>
        <strong>{{ hubState.selected.title || '默认方案' }}</strong>
        <BaseButton
          v-if="statusStore.currentAccountConnected && hubState.selected.id && (hubState.selected.type !== 'mine' || hubState.myScheme?.payload?.items?.length || hubState.personalSchemes?.some((p: any) => p.id === hubState.selected.id))"
          variant="secondary"
          size="sm"
          :disabled="actionBusy"
          @click="handleManualApplySelected"
        >
          应用到房间
        </BaseButton>
        <BaseButton
          variant="secondary"
          size="sm"
          @click="openCreatePersonal()"
        >
          + 新建方案
        </BaseButton>
        <BaseButton
          v-if="hubState.hubAvailable"
          variant="primary"
          size="sm"
          @click="openPublishModal()"
        >
          发布到工坊
        </BaseButton>
      </div>
    </div>

    <div v-if="!hubState.hubAvailable" class="dh-notice">
      当前为未签名开发构建，仅可浏览本地精选与自建方案。
    </div>

    <!-- ============ 视图 1：我的方案（4/3/2/1 固定列节奏 + 分组筛选防杂乱） ============ -->
    <div v-if="subView === 'mine'" class="dh-mine">
      <div class="dh-mine-bar">
        <div class="dh-tag-row">
          <button type="button" class="dh-tag-btn" :class="{ 'is-active': mineGroup === 'all' }" @click="mineGroup = 'all'">
            全部
          </button>
          <button type="button" class="dh-tag-btn tabular-nums" :class="{ 'is-active': mineGroup === 'custom' }" @click="mineGroup = 'custom'">
            自建 ({{ 1 + (hubState.personalSchemes?.length || 0) }})
          </button>
          <button type="button" class="dh-tag-btn tabular-nums" :class="{ 'is-active': mineGroup === 'curated' }" @click="mineGroup = 'curated'">
            精选 ({{ hubState.curated?.length || 0 }})
          </button>
          <button type="button" class="dh-tag-btn tabular-nums" :class="{ 'is-active': mineGroup === 'favorites' }" @click="mineGroup = 'favorites'">
            收藏 ({{ hubState.favorites?.length || 0 }})
          </button>
          <button type="button" class="dh-tag-btn tabular-nums" :class="{ 'is-active': mineGroup === 'submissions' }" @click="mineGroup = 'submissions'">
            发布 ({{ hubState.submissions?.length || 0 }})
          </button>
        </div>
        <input
          v-model="mineQuery"
          type="search"
          class="dh-search dh-search--mine"
          placeholder="筛选我的方案…"
        >
      </div>

      <!-- 1. 默认方案 + 自建方案 -->
      <section v-if="showCustomSection" class="dh-section">
        <div class="dh-sec-head">
          <h4>自建方案 <span class="dh-sec-count tabular-nums">{{ customTotalCount }}</span></h4>
          <button
            v-if="mineGroup === 'all' && filteredPersonalSchemes.length > MINE_FOLD_LIMIT"
            type="button"
            class="dh-fold-btn"
            @click="toggleGroupExpand('custom')"
          >
            {{ expandedMineGroups.custom ? '收起' : `展开全部 (${filteredPersonalSchemes.length})` }}
          </button>
        </div>
        <div v-if="customTotalCount > 0" class="dh-large-grid">
          <!-- 默认方案 -->
          <article
            v-if="showDefaultSchemeCard"
            class="dh-large-card"
            :class="{ 'is-selected': isSelected('mine', 'mine') }"
          >
            <div class="dh-large-card__preview" @click="openDefaultPreview">
              <RestaurantSchemeCanvas
                :width="defaultSchemeVisual.width"
                :height="defaultSchemeVisual.height"
                :items="defaultSchemeVisual.items"
                compact
              />
              <span class="dh-size-badge">{{ defaultSchemeVisual.width }}×{{ defaultSchemeVisual.height }}</span>
            </div>
            <div class="dh-large-card__body">
              <div class="dh-large-card__title" @click="openDefaultPreview">
                <strong class="truncate">{{ defaultSchemeVisual.title }}</strong>
                <div class="dh-title-badges">
                  <span v-if="isSelected('mine', 'mine')" class="dh-status-pill">使用中</span>
                  <span class="dh-mini-tag">默认</span>
                </div>
              </div>
              <div class="dh-large-card__meta tabular-nums">
                <span>{{ defaultSchemeVisual.tableCount }}桌 / {{ defaultSchemeVisual.stoveCount }}灶</span>
                <span v-if="defaultSchemeVisual.decorScore > 0">{{ Number(defaultSchemeVisual.decorScore).toLocaleString('zh-CN') }}分</span>
              </div>
              <div class="dh-large-card__foot">
                <span class="dh-muted">随布置自动保存</span>
                <button type="button" class="dh-use-btn" @click.stop="openDefaultPreview">
                  预览
                </button>
              </div>
            </div>
          </article>

          <!-- 用户自定义方案 -->
          <article
            v-for="p in visibleGroupSlice('custom', filteredPersonalSchemes)"
            :key="p.id"
            class="dh-large-card"
            :class="{ 'is-selected': isSelected('mine', p.id) }"
          >
            <div class="dh-large-card__preview" @click="openCustomPersonalPreview(p)">
              <RestaurantSchemeCanvas
                :width="p.width"
                :height="p.height"
                :items="p.payload?.items || []"
                compact
              />
              <span class="dh-size-badge">{{ p.width }}×{{ p.height }}</span>
            </div>
            <div class="dh-large-card__body">
              <div class="dh-large-card__title" @click="openCustomPersonalPreview(p)">
                <strong class="truncate">{{ p.title }}</strong>
                <div class="dh-title-badges">
                  <span v-if="isSelected('mine', p.id)" class="dh-status-pill">使用中</span>
                  <span class="dh-mini-tag">自建</span>
                </div>
              </div>
              <p v-if="p.note" class="dh-card-note">
                {{ p.note }}
              </p>
              <div class="dh-large-card__meta tabular-nums">
                <span>{{ p.tableCount }}桌 / {{ p.stoveCount }}灶</span>
                <span>{{ Number(p.decorScore || 0).toLocaleString('zh-CN') }}分</span>
              </div>
              <div class="dh-large-card__foot">
                <div class="flex items-center gap-1.5">
                  <button type="button" class="dh-fav-btn" @click.stop="openEditPersonal(p)">
                    编辑
                  </button>
                  <button type="button" class="dh-fav-btn is-danger" @click.stop="handleDeletePersonal(p)">
                    删除
                  </button>
                </div>
                <button type="button" class="dh-use-btn" @click.stop="openCustomPersonalPreview(p)">
                  预览
                </button>
              </div>
            </div>
          </article>
        </div>
        <EmptyState
          v-else
          bare
          title="没有匹配的自建方案"
          icon="i-carbon-search"
        />
      </section>

      <!-- 2. 精选方案（4/3/2/1 整齐列数） -->
      <section v-if="showCuratedSection" class="dh-section">
        <div class="dh-sec-head">
          <h4>精选方案 <span class="dh-sec-count tabular-nums">{{ filteredCuratedSchemes.length }}</span></h4>
          <span v-if="loadingState && !hubState.curated.length" class="dh-muted">加载中…</span>
          <span v-else-if="stateError && !hubState.curated.length" class="dh-muted">
            {{ stateError }}
            <button type="button" class="dh-retry-link" @click="fetchState(false)">
              重试
            </button>
          </span>
          <button
            v-else-if="mineGroup === 'all' && filteredCuratedSchemes.length > MINE_FOLD_LIMIT"
            type="button"
            class="dh-fold-btn"
            @click="toggleGroupExpand('curated')"
          >
            {{ expandedMineGroups.curated ? '收起' : `展开全部 (${filteredCuratedSchemes.length})` }}
          </button>
        </div>
        <div v-if="filteredCuratedSchemes.length" class="dh-large-grid">
          <article
            v-for="s in visibleGroupSlice('curated', filteredCuratedSchemes)"
            :key="s.id"
            class="dh-large-card"
            :class="{ 'is-selected': isSelected('curated', s.id) }"
          >
            <div class="dh-large-card__preview" @click="openCuratedPreview(s)">
              <RestaurantSchemeCanvas
                :width="s.width"
                :height="s.height"
                :items="s.items || []"
                compact
              />
              <span class="dh-size-badge">{{ s.width }}×{{ s.height }}</span>
            </div>
            <div class="dh-large-card__body">
              <div class="dh-large-card__title" @click="openCuratedPreview(s)">
                <strong class="truncate">{{ s.title }}</strong>
                <div class="dh-title-badges">
                  <span v-if="isSelected('curated', s.id)" class="dh-status-pill">使用中</span>
                  <span class="dh-mini-tag">{{ styleBadge(s.styleCategory) }}</span>
                </div>
              </div>
              <div class="dh-large-card__meta tabular-nums">
                <span>{{ s.tableCount }}桌 / {{ s.stoveCount }}灶</span>
                <span>{{ Number(s.decorScore || 0).toLocaleString('zh-CN') }}分</span>
                <span>均{{ s.avgWaiterSteps }}步</span>
              </div>
              <div class="dh-large-card__foot">
                <span class="dh-muted">{{ s.stageLabel || '精选' }}</span>
                <button type="button" class="dh-use-btn" @click.stop="openCuratedPreview(s)">
                  预览
                </button>
              </div>
            </div>
          </article>
        </div>
        <EmptyState
          v-else-if="!loadingState && !stateError"
          bare
          title="没有匹配的精选方案"
          icon="i-carbon-search"
        />
      </section>

      <!-- 3. 工坊收藏 -->
      <section v-if="showFavoritesSection" class="dh-section">
        <div class="dh-sec-head">
          <h4>工坊收藏 <span class="dh-sec-count tabular-nums">{{ filteredFavorites.length }}</span></h4>
          <button
            v-if="mineGroup === 'all' && filteredFavorites.length > MINE_FOLD_LIMIT"
            type="button"
            class="dh-fold-btn"
            @click="toggleGroupExpand('favorites')"
          >
            {{ expandedMineGroups.favorites ? '收起' : `展开全部 (${filteredFavorites.length})` }}
          </button>
        </div>
        <div v-if="filteredFavorites.length" class="dh-large-grid">
          <article
            v-for="fav in visibleGroupSlice('favorites', filteredFavorites)"
            :key="fav.id"
            class="dh-large-card"
            :class="{ 'is-selected': isSelected('plaza', fav.id) }"
          >
            <div class="dh-large-card__preview" @click="openPlazaPreview(fav)">
              <RestaurantSchemeCanvas
                :width="fav.width"
                :height="fav.height"
                :render-tiles="fav.renderTiles"
                :preview-svg="fav.previewSvg"
                compact
              />
              <span class="dh-size-badge">{{ fav.width }}×{{ fav.height }}</span>
            </div>
            <div class="dh-large-card__body">
              <div class="dh-large-card__title" @click="openPlazaPreview(fav)">
                <strong class="truncate">{{ fav.title }}</strong>
                <div class="dh-title-badges">
                  <span v-if="isSelected('plaza', fav.id)" class="dh-status-pill">使用中</span>
                  <span class="dh-mini-tag">{{ styleBadge(fav.styleCategory) }}</span>
                </div>
              </div>
              <div class="dh-large-card__meta tabular-nums">
                <span>{{ fav.authorName }}</span>
                <span>{{ Number(fav.decorScore || 0).toLocaleString('zh-CN') }}分</span>
              </div>
              <div class="dh-large-card__foot">
                <button type="button" class="dh-fav-btn is-fav" @click.stop="handleToggleFavorite({ ...fav, source: 'plaza' })">
                  已收藏
                </button>
                <button type="button" class="dh-use-btn" @click.stop="openPlazaPreview(fav)">
                  预览
                </button>
              </div>
            </div>
          </article>
        </div>
        <EmptyState
          v-else
          bare
          title="暂无收藏"
          icon="i-carbon-bookmark"
        />
      </section>

      <!-- 4. 我的发布 -->
      <section v-if="showSubmissionsSection" class="dh-section">
        <div class="dh-sec-head">
          <h4>我的发布 <span class="dh-sec-count tabular-nums">{{ filteredSubmissions.length }}</span></h4>
          <button
            v-if="mineGroup === 'all' && filteredSubmissions.length > MINE_FOLD_LIMIT"
            type="button"
            class="dh-fold-btn"
            @click="toggleGroupExpand('submissions')"
          >
            {{ expandedMineGroups.submissions ? '收起' : `展开全部 (${filteredSubmissions.length})` }}
          </button>
        </div>
        <div v-if="filteredSubmissions.length" class="dh-large-grid">
          <article
            v-for="sub in visibleGroupSlice('submissions', filteredSubmissions)"
            :key="sub.id"
            class="dh-large-card"
          >
            <div class="dh-large-card__preview" @click="openPlazaPreview(sub)">
              <RestaurantSchemeCanvas
                :width="sub.width"
                :height="sub.height"
                :render-tiles="sub.renderTiles"
                :preview-svg="sub.previewSvg"
                compact
              />
              <span class="dh-size-badge">{{ sub.width }}×{{ sub.height }}</span>
            </div>
            <div class="dh-large-card__body">
              <div class="dh-large-card__title" @click="openPlazaPreview(sub)">
                <strong class="truncate">{{ sub.title }}</strong>
                <div class="dh-title-badges">
                  <span class="dh-status-pill is-muted">{{ sub.status === 'published' ? `v${sub.revision}` : '已下架' }}</span>
                  <span class="dh-mini-tag">{{ styleBadge(sub.styleCategory) }}</span>
                </div>
              </div>
              <div class="dh-large-card__meta tabular-nums">
                <span>收藏 {{ sub.favoriteCount || 0 }}</span>
                <span>采用 {{ sub.usageCount || 0 }}</span>
              </div>
              <div class="dh-large-card__foot">
                <div class="flex items-center gap-1.5">
                  <button type="button" class="dh-fav-btn" @click.stop="openPublishModal(sub)">
                    修订
                  </button>
                  <button v-if="sub.status === 'published'" type="button" class="dh-fav-btn is-danger" @click.stop="handleWithdraw(sub)">
                    撤回
                  </button>
                </div>
                <button type="button" class="dh-use-btn" @click.stop="openPlazaPreview(sub)">
                  预览
                </button>
              </div>
            </div>
          </article>
        </div>
        <EmptyState
          v-else
          bare
          title="尚未发布"
          icon="i-carbon-share"
        />
      </section>
    </div>

    <!-- ============ 视图 2：创意工坊（4/3/2/1 固定列节奏 + 每页 12 套） ============ -->
    <div v-else class="dh-plaza">
      <div class="dh-toolbar">
        <div class="dh-toolbar__filters">
          <input
            v-model="plazaQuery"
            type="search"
            class="dh-search"
            placeholder="搜索方案名、简介或作者…"
            @keyup.enter="plazaPage = 1; fetchPlaza(false)"
          >
          <BaseSelect v-model="plazaSort" :options="sortOptions" class="dh-select" />
          <BaseSelect v-model="plazaSize" :options="sizeOptions" class="dh-select" />
          <label class="dh-fit-toggle">
            <input v-model="plazaFitOnly" type="checkbox">
            <span>仅看我家放得下 ({{ roomWidth }}×{{ roomHeight }})</span>
          </label>
        </div>
        <div class="dh-toolbar__right">
          <span v-if="plazaTotal > 0" class="dh-muted tabular-nums">共 {{ plazaTotal }} 套</span>
          <BaseButton variant="secondary" size="sm" class="dh-refresh-btn" :loading="loadingPlaza" @click="fetchPlaza(true)">
            刷新
          </BaseButton>
        </div>
      </div>

      <div class="dh-tag-row">
        <button type="button" class="dh-tag-btn" :class="{ 'is-active': plazaTag === '' }" @click="plazaTag = ''">
          全部标签
        </button>
        <button
          v-for="t in tagChoices"
          :key="t"
          type="button"
          class="dh-tag-btn"
          :class="{ 'is-active': plazaTag === t }"
          @click="plazaTag = plazaTag === t ? '' : t"
        >
          {{ t }}
        </button>
      </div>

      <div v-if="loadingPlaza && !plazaItems.length" class="dh-empty">
        正在加载创意工坊…
      </div>
      <EmptyState
        v-else-if="!plazaItems.length"
        bare
        title="没有找到符合条件的方案"
        icon="i-carbon-search"
      />
      <div v-else class="dh-large-grid">
        <article
          v-for="item in plazaItems"
          :key="item.id"
          class="dh-large-card"
          :class="{ 'is-selected': isSelected('plaza', item.id) }"
        >
          <div class="dh-large-card__preview" @click="openPlazaPreview(item)">
            <RestaurantSchemeCanvas
              :width="item.width"
              :height="item.height"
              :render-tiles="item.renderTiles"
              :preview-svg="item.previewSvg"
              compact
            />
            <span class="dh-size-badge">{{ item.width }}×{{ item.height }}</span>
          </div>
          <div class="dh-large-card__body">
            <div class="dh-large-card__title" @click="openPlazaPreview(item)">
              <strong class="truncate">{{ item.title }}</strong>
              <div class="dh-title-badges">
                <span v-if="isSelected('plaza', item.id)" class="dh-status-pill">使用中</span>
                <span class="dh-mini-tag">{{ styleBadge(item.styleCategory) }}</span>
              </div>
            </div>
            <div class="dh-large-card__meta tabular-nums">
              <span>{{ item.authorName }}</span>
              <span>{{ Number(item.decorScore || 0).toLocaleString('zh-CN') }}分</span>
              <span>均{{ item.avgWaiterSteps }}步</span>
            </div>
            <div class="dh-large-card__foot">
              <span class="dh-muted tabular-nums">收藏 {{ item.favoriteCount || 0 }} · 用 {{ item.usageCount || 0 }}</span>
              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  class="dh-fav-btn"
                  :class="{ 'is-fav': item.favorited }"
                  @click.stop="handleToggleFavorite({ ...item, source: 'plaza' })"
                >
                  {{ item.favorited ? '已收藏' : '收藏' }}
                </button>
                <button
                  type="button"
                  class="dh-use-btn"
                  @click.stop="openPlazaPreview(item)"
                >
                  预览
                </button>
              </div>
            </div>
          </div>
        </article>
      </div>

      <div v-if="plazaTotal > PLAZA_PAGE_SIZE" class="dh-pagination">
        <span class="dh-muted tabular-nums">共 {{ plazaTotal }} 套 · 第 {{ plazaPage }} / {{ plazaTotalPages }} 页</span>
        <div class="flex items-center gap-2">
          <BaseButton variant="secondary" size="sm" :disabled="plazaPage <= 1 || loadingPlaza" @click="plazaPage = Math.max(1, plazaPage - 1)">
            上一页
          </BaseButton>
          <BaseButton variant="secondary" size="sm" :disabled="plazaPage >= plazaTotalPages || loadingPlaza" @click="plazaPage = Math.min(plazaTotalPages, plazaPage + 1)">
            下一页
          </BaseButton>
        </div>
      </div>
    </div>

    <!-- 2.5D 高清实景大图预览弹窗 -->
    <DecorSchemePreviewModal
      :show="previewOpen"
      :scheme="previewScheme"
      :busy="actionBusy"
      :is-current="previewScheme ? isSelected(previewScheme.source, previewScheme.id) : false"
      :can-report="hubState.hubAvailable"
      @close="previewOpen = false"
      @select="handleSelectScheme"
      @toggle-favorite="handleToggleFavorite"
      @report="openReport"
    />

    <!-- 新建 / 编辑自建方案弹窗 -->
    <BaseModal
      :show="personalModalOpen"
      :title="editingPersonalId ? '编辑自建方案' : '新建自建方案'"
      max-width="460px"
      @close="personalModalOpen = false"
    >
      <div class="flex flex-col gap-3">
        <BaseInput
          v-model="personalForm.title"
          label="方案名称"
          placeholder="例如：15×15 日常翻台方案"
          maxlength="24"
        />
        <div class="flex flex-col gap-1">
          <div class="flex items-center justify-between text-xs text-[var(--ui-muted)]">
            <span>备注（选填）</span>
            <span class="tabular-nums">{{ personalForm.note.length }} / 60</span>
          </div>
          <BaseTextarea
            v-model="personalForm.note"
            placeholder="记录适用阶段、布局亮点或备忘"
            :maxlength="60"
            :rows="2"
          />
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <BaseButton variant="secondary" size="sm" @click="personalModalOpen = false">
            取消
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="actionBusy" @click="submitPersonalScheme">
            保存
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <!-- 发布 / 修订弹窗 -->
    <BaseModal
      :show="publishOpen"
      :title="reviseTargetId ? '提交方案修订版' : '发布到创意工坊'"
      max-width="520px"
      @close="publishOpen = false"
    >
      <div class="flex flex-col gap-3">
        <BaseSelect
          v-if="!reviseTargetId"
          v-model="publishForm.sourceSchemeId"
          label="来源方案"
          :options="publishSourceOptions"
        />
        <BaseInput v-model="publishForm.title" label="方案名称（2–24 字）" placeholder="禁止链接/微信号等推广" maxlength="24" />
        <BaseInput v-if="!reviseTargetId" v-model="publishForm.authorName" label="作者署名（1–16 字）" placeholder="你的展示昵称" maxlength="16" />
        <BaseSelect v-model="publishForm.styleCategory" label="方案流派" :options="styleOptions" />
        <BaseInput v-model="publishForm.summary" label="简介说明（选填，120 字内）" placeholder="说明动线思路或得分亮点" maxlength="120" />
        <div>
          <span class="block text-xs text-[var(--ui-muted)] mb-1.5">标签（最多 4 个）</span>
          <div class="flex flex-wrap gap-1.5">
            <button
              v-for="t in tagChoices"
              :key="t"
              type="button"
              class="dh-tag-btn"
              :class="{ 'is-active': publishForm.tags.includes(t) }"
              @click="togglePublishTag(t)"
            >
              {{ t }}
            </button>
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-2">
          <BaseButton variant="secondary" size="sm" @click="publishOpen = false">
            取消
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="actionBusy" @click="submitPublish">
            {{ reviseTargetId ? '发布修订版' : '立即发布' }}
          </BaseButton>
        </div>
      </div>
    </BaseModal>

    <!-- 举报弹窗 -->
    <BaseModal :show="reportOpen" title="举报工坊方案" max-width="420px" @close="reportOpen = false">
      <div class="flex flex-col gap-3">
        <BaseInput v-model="reportReason" label="举报原因（选填）" placeholder="推广引流、异常布局等" />
        <div class="flex justify-end gap-2">
          <BaseButton variant="secondary" size="sm" @click="reportOpen = false">
            取消
          </BaseButton>
          <BaseButton variant="primary" size="sm" :loading="actionBusy" @click="submitReport">
            提交举报
          </BaseButton>
        </div>
      </div>
    </BaseModal>
  </div>
</template>

<style scoped>
.dh-root {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.dh-header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.dh-current-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
  color: var(--ui-ink);
}

.dh-muted {
  color: var(--ui-muted);
  font-size: 12px;
}

.dh-notice {
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid rgba(245, 158, 11, 0.35);
  background: rgba(245, 158, 11, 0.1);
  color: var(--ui-ink);
  font-size: 12px;
}

.dh-mine {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.dh-plaza {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.dh-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.dh-sec-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.dh-sec-head h4 {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
  color: var(--ui-ink);
}

/* 统一 36px 对齐工具栏 */
.dh-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.dh-toolbar__filters {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  flex: 1;
  min-width: 0;
}

.dh-toolbar__right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.dh-search {
  min-width: 190px;
  flex: 1 1 210px;
  max-width: 280px;
  height: 36px;
  padding: 0 12px;
  border-radius: 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface);
  color: var(--ui-ink);
  font-size: 13px;
  outline: none;
  box-sizing: border-box;
}

.dh-search:focus {
  border-color: var(--ui-primary);
}

.dh-select {
  width: 142px;
  --n-height: 36px;
}

.dh-toolbar__filters :deep(.n-base-selection) {
  --n-height: 36px !important;
  height: 36px !important;
  min-height: 36px !important;
  display: flex;
  align-items: center;
  border-radius: 10px;
}

.dh-toolbar__filters :deep(.n-base-selection-label) {
  height: 34px !important;
  line-height: 34px !important;
}

.dh-fit-toggle {
  height: 36px;
  padding: 0 10px;
  border-radius: 10px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ui-ink);
  cursor: pointer;
  white-space: nowrap;
  box-sizing: border-box;
}

.dh-refresh-btn {
  height: 36px !important;
  min-height: 36px !important;
  padding-top: 0 !important;
  padding-bottom: 0 !important;
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
}

.dh-tag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.dh-tag-btn {
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface);
  color: var(--ui-muted);
  font-size: 12px;
  cursor: pointer;
}

.dh-tag-btn.is-active {
  border-color: var(--ui-primary);
  background: var(--ui-selected-bg);
  color: var(--ui-primary);
  font-weight: 600;
}

/* 固定 4 / 3 / 2 / 1 列整齐节奏 */
.dh-mine-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.dh-search--mine {
  max-width: 240px;
  min-width: 180px;
  flex: 0 1 220px;
}

.dh-sec-count {
  margin-left: 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ui-muted);
}

.dh-fold-btn {
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-soft);
  color: var(--ui-ink);
  font-size: 12px;
  cursor: pointer;
}

.dh-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding-top: 6px;
}

.dh-large-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (min-width: 1920px) {
  .dh-large-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 14px;
  }
}

@media (max-width: 1159px) {
  .dh-large-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
}

.dh-large-card {
  display: flex;
  flex-direction: row;
  align-items: stretch;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 14px;
  border: 1px solid var(--ui-border);
  background: var(--ui-surface);
  transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
}

.dh-large-card:hover {
  border-color: var(--ui-selected-border);
  box-shadow: var(--ui-shadow-sm);
  transform: translateY(-1px);
}

.dh-large-card.is-selected {
  border-color: var(--ui-primary);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--ui-primary) 35%, transparent);
}

.dh-large-card__preview {
  position: relative;
  width: 148px;
  align-self: center;
  flex-shrink: 0;
  aspect-ratio: 920 / 560;
  padding: 3px;
  border-radius: 10px;
  border: 1px solid color-mix(in srgb, var(--ui-border) 80%, transparent);
  background: radial-gradient(circle at 50% 35%, color-mix(in srgb, var(--ui-surface) 90%, #f5e6c8 10%), var(--ui-bg-soft));
  overflow: hidden;
  cursor: pointer;
}

.dh-size-badge {
  position: absolute;
  right: 4px;
  bottom: 4px;
  padding: 1px 5px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.62);
  color: #fff;
  font-size: 9.5px;
  font-weight: 600;
  line-height: 1.35;
  font-variant-numeric: tabular-nums;
}

.dh-large-card__body {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  flex: 1;
  min-width: 0;
  gap: 5px;
  padding: 1px 0;
}

.dh-large-card__title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 13.5px;
  color: var(--ui-ink);
  cursor: pointer;
}

.dh-title-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.dh-status-pill {
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ui-primary) 15%, transparent);
  color: var(--ui-primary);
  font-size: 10.5px;
  font-weight: 650;
  line-height: 1.4;
}

.dh-status-pill.is-muted {
  background: var(--ui-bg-soft);
  color: var(--ui-muted);
}

.dh-card-note {
  margin: 0;
  font-size: 11.5px;
  color: var(--ui-muted);
  line-height: 1.35;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.dh-large-card__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  font-size: 11.5px;
  color: var(--ui-muted);
}

.dh-mini-tag {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 6px;
  background: var(--ui-bg-soft);
  color: var(--ui-ink);
  font-size: 10.5px;
  font-weight: 600;
}

.dh-large-card__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding-top: 2px;
}

.dh-fav-btn,
.dh-use-btn {
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid var(--ui-border);
  background: var(--ui-bg-soft);
  color: var(--ui-ink);
  font-size: 11.5px;
  cursor: pointer;
}

.dh-fav-btn.is-fav {
  border-color: color-mix(in srgb, var(--ui-warning) 55%, transparent);
  background: color-mix(in srgb, var(--ui-warning) 16%, transparent);
  color: var(--ui-warning);
  font-weight: 600;
}

.dh-fav-btn.is-danger {
  color: var(--ui-danger, #b91c1c);
}

.dh-retry-link {
  margin-left: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ui-primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  text-decoration: underline;
}

.dh-empty {
  padding: 32px;
  text-align: center;
  color: var(--ui-muted);
  font-size: 13px;
}

@media (max-width: 719px) {
  .dh-search,
  .dh-search--mine {
    max-width: none;
    width: 100%;
    flex-basis: 100%;
  }

  .dh-select {
    flex: 1 1 130px;
  }

  .dh-large-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 10px;
  }
}

@media (max-width: 420px) {
  .dh-large-card {
    gap: 10px;
    padding: 8px 10px;
  }

  .dh-large-card__preview {
    width: 112px;
  }
}
</style>
