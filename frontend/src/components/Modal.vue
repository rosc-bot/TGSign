<template>
  <Teleport to="body">
    <div v-if="open" :class="z" class="fixed inset-0 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div class="absolute inset-0 bg-black/65 backdrop-blur-sm" @click="$emit('close')"></div>
      <div class="relative w-full rounded-t-[1.8rem] sm:rounded-[1.8rem] shadow-2xl border border-white/10 bg-[#0e1626] max-h-[92dvh] flex flex-col" :class="wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'">
        <div class="flex items-start justify-between gap-4 px-5 sm:px-6 pt-5 pb-3 border-b border-slate-100">
          <div>
            <h3 class="text-base font-bold text-slate-900">{{ title }}</h3>
            <p v-if="subtitle" class="text-[12px] text-slate-500 mt-0.5">{{ subtitle }}</p>
          </div>
          <button class="icon-btn shrink-0" aria-label="关闭" @click="$emit('close')">✕</button>
        </div>
        <div class="overflow-y-auto px-5 sm:px-6 py-4"><slot /></div>
        <div v-if="$slots.footer" class="px-5 sm:px-6 py-4 border-t border-slate-100 flex flex-wrap gap-2 justify-end">
          <slot name="footer" />
        </div>
      </div>
    </div>
  </Teleport>
</template>
<script setup>
defineProps({ open: Boolean, title: String, subtitle: String, wide: Boolean, z: { type: String, default: 'z-40' } })
defineEmits(['close'])
</script>
