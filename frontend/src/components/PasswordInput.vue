<template>
  <div class="relative" :class="wrapClass">
    <input :value="modelValue" @input="$emit('update:modelValue', $event.target.value)"
      :type="show ? 'text' : 'password'" :class="[inputClass, 'w-full !pr-11']"
      :placeholder="placeholder" :autocomplete="autocomplete" :required="required" />
    <button type="button" @click="show = !show" tabindex="-1"
      class="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-200 transition"
      :aria-label="show ? '隐藏密码' : '显示密码'" :title="show ? '隐藏密码' : '显示密码'">
      <svg v-if="!show" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
      <svg v-else width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>
    </button>
  </div>
</template>

<script setup>
import { ref, computed, useAttrs } from 'vue'
defineProps({
  modelValue: { type: String, default: '' },
  placeholder: { type: String, default: '' },
  autocomplete: { type: String, default: 'off' },
  required: { type: Boolean, default: false },
})
defineEmits(['update:modelValue'])
const show = ref(false)
const attrs = useAttrs()
const inputClass = computed(() => attrs.class || 'input')
const wrapClass = computed(() => {
  const c = String(attrs.class || '')
  return [c.includes('flex-1') ? 'flex-1' : '', c.includes('min-w-[140px]') ? 'min-w-[140px]' : ''].join(' ')
})
</script>
