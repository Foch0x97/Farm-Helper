export {};

function createQingMeiActivityService(deps: any) {
    const {
        types,
        sendMsgAsync,
        GatewayError,
        getBag,
        getBagItems,
        getMutantEffectsByIds,
        getActivityWindows,
        getSystemDateKey,
        reportActivityShare,
        int64String,
        int64Number,
        bytesToText,
        itemDto,
        textContent,
        businessError,
        positiveDecimal,
        activityWindowIsActive,
        serializeMutation,
        getActivityCenterSnapshot,
    } = deps;

    const QINGMEI_DAILY_ACTIVITY_ID = '2026121701';
    const QINGMEI_BREW_ACTIVITY_ID = '2026121702';
    const QINGMEI_ITEM_ID = 40017;
    const QINGMEI_DAILY_GRANT_ID = 5;
    const QUERY_QINGMEI_OPERATE_TYPE = 7;
    const CLAIM_QINGMEI_SEED_OPERATE_TYPE = 4;
    const START_QINGMEI_BREW_OPERATE_TYPE = 14;
    const CONTINUE_QINGMEI_BREW_OPERATE_TYPE = 15;
    const SELL_QINGMEI_BREW_OPERATE_TYPE = 16;
    const QINGMEI_SHARE_SOURCE = 32;
    const QINGMEI_SHARE_SCENE = 216;
    const QINGMEI_SHARED_SETTLEMENT_MODE = 2;
    const QINGMEI_DAILY_ALREADY_CLAIMED_CODE = 1034014;
    // December parameters verified against qq-farm-bot-404 (53a55c8, 2026-12-19).
    let qingMeiSeedClaimedDateKey = '';
    async function ensureActive() {
        const windows = await getActivityWindows();
        if (!windows.some((a:any)=>['2026121700','2026121701','2026121702'].includes(String(a.id)) && activityWindowIsActive(a)))
            throw businessError('QINGMEI_INACTIVE', '本期琼酿换万金尚未开放或已结束');
    }

    async function operateQingMei(requestType: any, payload: any, expectedErrorCodes: number[] = []): Promise<any> {
        const body = Buffer.from(requestType.encode(requestType.create(payload)).finish());
        const { body: replyBody } = await sendMsgAsync(
            'gamepb.activitypb.ActivityService',
            'Operate',
            body,
            { expectedErrorCodes },
        );
        const reply = types.ActivityOperateReply.decode(replyBody);
        if (int64String(reply.activity_id) !== String(payload.activity_id) || int64String(reply.operate_type) !== String(payload.operate_type))
            throw businessError('QINGMEI_RECEIPT_UNCONFIRMED', '活动回执不匹配，请刷新核对，勿重复提交');
        return reply;
    }

    async function queryQingMeiReply(): Promise<any> {
        return operateQingMei(types.QueryActivityRequest, {
            activity_id: QINGMEI_BREW_ACTIVITY_ID,
            operate_type: QUERY_QINGMEI_OPERATE_TYPE,
        });
    }

    function qingMeiIngredients(bagReply: any): any[] {
        return getBagItems(bagReply)
            .filter((item: any) => int64Number(item?.id) === QINGMEI_ITEM_ID && BigInt(int64String(item?.count)) > 0n)
            .map((item: any) => {
                const mutantTypes = (Array.isArray(item?.mutant_types) ? item.mutant_types : (Array.isArray(item?.mutantTypes) ? item.mutantTypes : []))
                    .map(int64String)
                    .filter((value: string) => value !== '0');
                const mutantEffects = getMutantEffectsByIds(mutantTypes);
                const uid = int64String(item?.uid);
                return {
                    ...itemDto(item),
                    uid,
                    mutantTypes,
                    mutantEffects,
                    mutantTypeNames: mutantEffects.map((effect: any) => effect.name),
                    key: `${uid}:${mutantTypes.join(',')}`,
                };
            });
    }

    function qingMeiDto(reply: any, ingredients: any[] | null = null) {
        const activity = reply?.data?.activity;
        const brew = reply?.data?.qingmei_brew || {};
        const quote = reply?.qingmei_quote || reply?.data?.qingmei_quote || null;
        const dailySeed = reply?.data?.qingmei_daily_seed || null;
        const currentRound = int64Number(brew.current_round);
        const started = int64Number(brew.base_gold) > 0;
        const maxRounds = Math.max(1, int64Number(brew.max_rounds) || 3);
        const quotePrices = (Array.isArray(brew.quote_prices) ? brew.quote_prices : []).map(int64String);
        const quoteTotals = (Array.isArray(brew.quote_totals) ? brew.quote_totals : []).map(int64String);
        const rules = textContent(activity?.extra);
        const dailySeedClaimed = qingMeiSeedClaimedDateKey === getSystemDateKey() || !!dailySeed?.claimed;
        return {
            activityId: int64String(activity?.activity_id) === '0' ? QINGMEI_BREW_ACTIVITY_ID : int64String(activity?.activity_id),
            dailyActivityId: QINGMEI_DAILY_ACTIVITY_ID,
            name: bytesToText(activity?.name) || '琼酿换万金',
            startTime: int64String(activity?.begin_time),
            endTime: int64String(activity?.end_time),
            rules,
            ingredient: itemDto({ item_id: QINGMEI_ITEM_ID, count: ingredients?.reduce((sum: bigint, item: any) => sum + BigInt(item.count), 0n).toString() || '0' }),
            ingredients: ingredients || [],
            balance: ingredients === null ? null : ingredients.reduce((sum: bigint, item: any) => sum + BigInt(item.count), 0n).toString(),
            balanceKnown: ingredients !== null,
            baseGold: int64String(brew.base_gold),
            basePrice: int64String(brew.base_price),
            guaranteedPrice: int64String(brew.guaranteed_price),
            currentRound,
            started,
            maxRounds,
            finished: !!brew.finished,
            quotePrices,
            quoteTotals,
            quote: quote ? {
                round: int64Number(quote.round),
                unitPrice: int64String(quote.unit_price),
                totalGold: int64String(quote.total_gold),
                doubled: !!quote.doubled,
            } : null,
            dailySeed: {
                claimed: dailySeedClaimed,
                grantId: dailySeed ? int64String(dailySeed?.grant?.grant_id) : String(QINGMEI_DAILY_GRANT_ID),
                reward: itemDto(dailySeed?.grant?.item),
            },
            actions: {
                claimSeed: { enabled: !dailySeedClaimed, available: !dailySeedClaimed },
                start: { enabled: ingredients === null || ingredients.length > 0, available: ingredients === null || ingredients.length > 0 },
                continue: { enabled: currentRound < maxRounds && !brew.finished && int64Number(brew.base_gold) > 0, available: currentRound < maxRounds && !brew.finished && int64Number(brew.base_gold) > 0 },
                settle: { enabled: quoteTotals.length > 0 || !!brew.finished, available: quoteTotals.length > 0 || !!brew.finished },
            },
        };
    }

    async function getCurrentQingMeiActivity() {
        const activityWindows = await getActivityWindows();
        const qingMeiWindow = activityWindows.find((activity: any) => (
            [QINGMEI_DAILY_ACTIVITY_ID, QINGMEI_BREW_ACTIVITY_ID, '2026121700'].includes(String(activity?.id || ''))
            && activityWindowIsActive(activity)
        ));
        if (!qingMeiWindow) return null;
    
        const reply = await queryQingMeiReply();
        if (!reply.data?.qingmei_daily_seed) {
            const body = Buffer.from(types.GetGroupRequest.encode(types.GetGroupRequest.create({group_id:'2026121700'})).finish());
            const response = await sendMsgAsync('gamepb.activitypb.ActivityService','GetGroup',body);
            const group = types.GetGroupReply.decode(response.body).group;
            const daily = group?.children?.find((a:any)=>int64String(a.activity?.activity_id)==='2026121701');
            if (daily?.qingmei_daily_seed) {
                reply.data ||= {};
                reply.data.qingmei_daily_seed = daily.qingmei_daily_seed;
            }
        }
        let ingredients: any[] | null = null;
        let rewardBalance: string | null = null;
        try {
            const bag = await getBag();
            ingredients = qingMeiIngredients(bag);
            rewardBalance = getBagItems(bag).filter((item:any)=>int64String(item.id??item.item_id)==='1005').reduce((sum:bigint,item:any)=>sum+BigInt(int64String(item.count)),0n).toString();
        } catch {}
        return { ...qingMeiDto(reply, ingredients), rewardBalance };
    }

    async function claimQingMeiDailySeed() {
        return serializeMutation(async () => {
            await ensureActive();
            let reply: any = null;
            let alreadyClaimed = false;
            try {
                reply = await operateQingMei(types.ClaimQingMeiDailySeedRequest, {
                    activity_id: QINGMEI_DAILY_ACTIVITY_ID,
                    operate_type: CLAIM_QINGMEI_SEED_OPERATE_TYPE,
                    params: { grant_id: QINGMEI_DAILY_GRANT_ID },
                }, [QINGMEI_DAILY_ALREADY_CLAIMED_CODE]);
            } catch (error: any) {
                if (!(error instanceof GatewayError) || error.code !== QINGMEI_DAILY_ALREADY_CLAIMED_CODE) {
                    throw error;
                }
                alreadyClaimed = true;
            }
            qingMeiSeedClaimedDateKey = getSystemDateKey();
            return {
                rewards: (Array.isArray(reply?.rewards) ? reply.rewards : []).map(itemDto),
                message: alreadyClaimed ? '今日黑布林种子已经领取，无需重复领取' : '黑布林种子领取成功',
                snapshot: await getActivityCenterSnapshot(),
            };
        });
    }

    async function startQingMeiBrew(input: unknown) {
        return serializeMutation(async () => {
            await ensureActive();
            const bagReply = await getBag();
            const candidates = qingMeiIngredients(bagReply);
            let requested: any[];
            if (Array.isArray(input)) {
                requested = input;
            } else {
                const legacyCount = positiveDecimal(input, 'INVALID_QINGMEI_COUNT', 'count');
                const candidate = candidates.find((item: any) => BigInt(item.count) >= BigInt(legacyCount));
                requested = [{ uid: candidate?.uid, count: legacyCount }];
            }
            if (requested.length === 0) throw businessError('INVALID_QINGMEI_INGREDIENTS', '至少选择一组黑布林');
            const seenUids = new Set<string>();
            const ingredients = requested.map((entry: any) => {
                const uid = positiveDecimal(entry?.uid, 'INVALID_QINGMEI_UID', 'uid');
                const count = positiveDecimal(entry?.count, 'INVALID_QINGMEI_COUNT', 'count');
                if (seenUids.has(uid)) throw businessError('DUPLICATE_QINGMEI_UID', `青梅 UID ${uid} 重复`);
                seenUids.add(uid);
                const candidate = candidates.find((item: any) => item.uid === uid);
                if (!candidate || BigInt(candidate.count) < BigInt(count)) {
                    throw businessError('INSUFFICIENT_QINGMEI', `青梅 UID ${uid} 数量不足`);
                }
                return { uid, count };
            });
            const totalCount = ingredients.reduce((sum: bigint, item: any) => sum + BigInt(item.count), 0n).toString();
            const reply = await operateQingMei(types.StartQingMeiBrewRequest, {
                activity_id: QINGMEI_BREW_ACTIVITY_ID,
                operate_type: START_QINGMEI_BREW_OPERATE_TYPE,
                params: { ingredients },
            });
            return {
                activity: qingMeiDto(reply),
                message: `已投入 ${totalCount} 个黑布林开始酿造`,
                snapshot: await getActivityCenterSnapshot(),
            };
        });
    }

    async function continueQingMeiBrew() {
        return serializeMutation(async () => {
            await ensureActive();
            const reply = await operateQingMei(types.ContinueQingMeiBrewRequest, {
                activity_id: QINGMEI_BREW_ACTIVITY_ID,
                operate_type: CONTINUE_QINGMEI_BREW_OPERATE_TYPE,
                params: {},
            });
            const quote = reply?.qingmei_quote || reply?.data?.qingmei_quote;
            return {
                quote: quote ? {
                    round: int64Number(quote.round),
                    unitPrice: int64String(quote.unit_price),
                    totalGold: int64String(quote.total_gold),
                    doubled: !!quote.doubled,
                } : null,
                message: quote ? `第 ${int64Number(quote.round)} 轮报价：${int64String(quote.total_gold)} 金豆` : '酿造进度已更新',
                snapshot: await getActivityCenterSnapshot(),
            };
        });
    }

    async function settleQingMeiBrew() {
        return serializeMutation(async () => {
            await ensureActive();
            await reportActivityShare(QINGMEI_SHARE_SOURCE, QINGMEI_SHARE_SCENE);
            const reply = await operateQingMei(types.SettleQingMeiBrewRequest, {
                activity_id: QINGMEI_BREW_ACTIVITY_ID,
                operate_type: SELL_QINGMEI_BREW_OPERATE_TYPE,
                params: { settlement_mode: QINGMEI_SHARED_SETTLEMENT_MODE },
            });
            const settlement = reply?.qingmei_settlement || null;
            const settlementReward = settlement?.reward ? [itemDto(settlement.reward)] : [];
            return {
                rewards: settlementReward.length > 0 ? settlementReward : (Array.isArray(reply.rewards) ? reply.rewards : []).map(itemDto),
                settlement: settlement ? {
                    mode: int64Number(settlement.settlement_mode),
                    totalGold: int64String(settlement.total_gold),
                } : { mode: QINGMEI_SHARED_SETTLEMENT_MODE, totalGold: '0' },
                message: settlement
                    ? `分享出售成功（1.5倍），获得 ${int64String(settlement.total_gold)} 金豆`
                    : '结算回执未附奖励明细，请刷新并核对背包，勿重复提交',
                snapshot: await getActivityCenterSnapshot(),
            };
        });
    }

    return {
        getCurrentQingMeiActivity,
        claimQingMeiDailySeed,
        startQingMeiBrew,
        continueQingMeiBrew,
        settleQingMeiBrew,
    };
}

module.exports = { createQingMeiActivityService };
