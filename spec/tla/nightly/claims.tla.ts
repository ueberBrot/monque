let currentClaim = 0;
let latestClaim = 0;
let expired = false;
let unfinished = 0;
let completedBy = 0;
let staleWrite = false;

export const acquire = () => {
  if (currentClaim !== 0 || completedBy !== 0 || latestClaim === 4) {
    return;
  }

  latestClaim += 1;
  currentClaim = latestClaim;
  unfinished += 2 ** (latestClaim - 1);
};

export const expire = () => {
  if (currentClaim !== 0) {
    expired = true;
  }
};

export const recover = () => {
  if (expired) {
    currentClaim = 0;
    expired = false;
  }
};

export const finish = (claim: 1 | 2 | 3 | 4, success: boolean) => {
  const bit = 2 ** (claim - 1);

  if (Math.floor(unfinished / bit) % 2 === 0) {
    return;
  }

  unfinished -= bit;

  if (currentClaim !== claim || expired) {
    return;
  }

  staleWrite = claim !== latestClaim || completedBy !== 0;
  currentClaim = 0;

  if (success) {
    completedBy = claim;
  }
};

export const onlyCurrentClaimWrites = () => !staleWrite;

export const completedJobIsUnclaimed = () =>
  completedBy === 0 || (completedBy === latestClaim && currentClaim === 0);

export const onlyOwnersExpire = () => !expired || currentClaim !== 0;
