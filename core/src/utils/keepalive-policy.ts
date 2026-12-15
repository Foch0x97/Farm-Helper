export {};

const HEARTBEAT_STALE_AFTER_MS = 30000;
// 判死前多给两次心跳容忍，避免服务端短暂抖动（60~90s 内恢复）触发频繁掉线。
const MAX_HEARTBEAT_MISSES = 5;

function shouldTerminateForHeartbeat(missCount: number, inboundSilenceMs: number): boolean {
    return Number(missCount) >= MAX_HEARTBEAT_MISSES
        && Number(inboundSilenceMs) > HEARTBEAT_STALE_AFTER_MS;
}

module.exports = {
    HEARTBEAT_STALE_AFTER_MS,
    MAX_HEARTBEAT_MISSES,
    shouldTerminateForHeartbeat,
};
