// FIXME(#2131): Clean up state management so that the `parseError` function is pure.
let verboseErrors = false;

export const getVerboseErrors = () => verboseErrors;

export const setVerboseErrors = (value: boolean) => {
  verboseErrors = value;
};
