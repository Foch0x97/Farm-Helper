<script setup lang="ts">
import type { CareerHarvestSteal as Career } from '@/components/CareerHarvestSteal.vue'
import CareerHarvestSteal from '@/components/CareerHarvestSteal.vue'

defineProps<{ career: Career, title: string }>()
</script>

<template>
  <section class="ov-card">
    <h3 class="ov-card__title">{{ title }}</h3>
    <CareerHarvestSteal :career="career" variant="tiles" />
  </section>
</template>

<style scoped src="@/styles/overview.css"></style>
