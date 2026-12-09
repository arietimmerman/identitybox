<script setup lang="ts">
defineOptions({ name: 'IdentityBoxBrand' });
</script>

<template>
  <span class="limosa-brand" aria-label="Limosa Identitybox">
    <img src="/brand/limosa-bird.png" width="54" height="42" alt="" />
    <span class="limosa-wordmark" aria-hidden="true">
      <span class="limosa-name">Limosa</span>
      <span class="limosa-descriptor">Identitybox</span>
    </span>
  </span>
</template>

<style scoped>
.limosa-brand {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  vertical-align: middle;
  color: #08234b;
  line-height: 1;
  white-space: nowrap;
}
.limosa-brand img {
  flex-shrink: 0;
  object-fit: contain;
}
.limosa-wordmark {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
}
.limosa-name {
  font-size: 1.65rem;
  font-weight: 650;
  letter-spacing: -0.055em;
}
.limosa-descriptor {
  font-size: 0.65rem;
  font-weight: 500;
  letter-spacing: 0.14em;
}
</style>
