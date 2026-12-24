<template>
  <button type="button" role="switch" :aria-checked="modelValue" :title="modelValue ? '已启用，点击暂停' : '已暂停，点击启用'"
    class="relative inline-flex w-11 h-10 items-center shrink-0 disabled:opacity-50" :disabled="disabled"
    @click="$emit('update:modelValue', !modelValue)">
    <span class="w-11 h-6 rounded-full transition" :class="modelValue ? 'bg-emerald-500' : 'bg-slate-300'">
      <span class="block w-5 h-5 mt-0.5 rounded-full bg-white shadow transition-transform" :class="modelValue ? 'translate-x-[22px]' : 'translate-x-0.5'"></span>
    </span>
  </button>
</template>
<script setup>
defineProps({ modelValue: Boolean, disabled: Boolean })
defineEmits(['update:modelValue'])
</script>
