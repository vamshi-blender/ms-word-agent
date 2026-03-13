Office.onReady(() => {
  if (typeof Office.actions?.associate === "function") {
    Office.actions.associate("noop", () => {});
  }
});
