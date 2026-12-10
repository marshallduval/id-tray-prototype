// Developer options panel controller.

export function createDevPanel({
  devEl, devToggleBtn, devTodayInput, skipCAInput, revCAInput, showCtlInput,
  useNativeInput, devRecheckBtn, hasRawText, onRecheck, onEngineChange
}) {
  function devToday() {
    const v = devTodayInput.value;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  }

  devToggleBtn.onclick = () => {
    devEl.hidden = !devEl.hidden;
    if (!devEl.hidden) {
      devEl.open = true;
      devEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  };

  if (/dev/.test(location.hash + location.search)) {
    devEl.hidden = false;
    devEl.open = true;
  }

  skipCAInput.onchange = () => { if (hasRawText()) onRecheck(); };
  revCAInput.onchange = () => { if (revCAInput.checked && hasRawText()) onRecheck(); };
  showCtlInput.onchange = () => { if (hasRawText()) onRecheck(); };
  devRecheckBtn.onclick = () => { if (hasRawText()) onRecheck(); };
  devTodayInput.onchange = () => { if (hasRawText()) onRecheck(); };
  useNativeInput.onchange = () => onEngineChange(useNativeInput.checked);

  return {
    devToday,
    isSkipCA: () => skipCAInput.checked,
    isAutoRevCA: () => Boolean(revCAInput && revCAInput.checked),
    isShowCtl: () => showCtlInput.checked,
    isUseNative: () => useNativeInput.checked
  };
}
