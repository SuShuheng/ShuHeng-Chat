/** Hard cap shared by settings, stream decoding, dispatch and history. */
export const MAX_APP_TOOL_CALLS = 30
export const MAX_IMAGE_OUTPUTS_PER_CALL = 4
export const MAX_TURN_IMAGE_CANDIDATES = MAX_APP_TOOL_CALLS * MAX_IMAGE_OUTPUTS_PER_CALL
