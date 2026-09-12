```dataviewjs
(async () => {
  const app = window.app;
  const runtime = await window.demoVault.ensureRuntime(app);
  await window.demoVault.renderIntegrity(dv, runtime);
})();
```
