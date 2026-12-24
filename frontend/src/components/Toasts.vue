<template>
  <div class="fixed top-4 right-4 left-4 sm:left-auto z-[60] flex flex-col gap-2 items-end pointer-events-none">
    <div v-for="t in store.toasts" :key="t.id"
      class="toast-in pointer-events-auto max-w-sm w-full sm:w-auto px-4 py-3 rounded-2xl border shadow-lg text-[13px] font-medium"
      :class="t.type === 'error' ? 'bg-rose-500/15 border-rose-400/45 text-rose-200 backdrop-blur-xl' : 'bg-emerald-500/15 border-emerald-400/45 text-emerald-200 backdrop-blur-xl'">
      {{ t.message }}
    </div>
  </div>
  <Modal :open="!!store.confirmState" :title="store.confirmState?.title" z="z-50" @close="resolveConfirm(false)">
    <p class="text-[13px] text-slate-600 leading-relaxed whitespace-pre-line">{{ store.confirmState?.message }}</p>
    <template #footer>
      <button class="btn-ghost" @click="resolveConfirm(false)">取消</button>
      <button :class="store.confirmState?.danger ? 'btn-danger' : 'btn-primary'" @click="resolveConfirm(true)">
        {{ store.confirmState?.confirmText || '确认' }}
      </button>
    </template>
  </Modal>
</template>
<script setup>
import { store, resolveConfirm } from '../store.js'
import Modal from './Modal.vue'
</script>
