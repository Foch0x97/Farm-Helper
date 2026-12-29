const { toNum } = require('./utils');

export function getRewardSummary(items: any[]): string {
    const list: any[] = Array.isArray(items) ? items : [];
    const summary: string[] = [];
    for (const it of list) {
        const id: number = toNum(it?.id);
        const count: number = toNum(it?.count);
        if (count <= 0) continue;
        if (id === 1 || id === 1001) summary.push(`金币${count}`);
        else if (id === 2 || id === 1101) summary.push(`经验${count}`);
        else if (id === 1002) summary.push(`点券${count}`);
        else if (id === 1004) summary.push(`钻石${count}`);
        else if (id === 1005) summary.push(`金豆豆${count}`);
        else if (id === 1007) summary.push(`金券${count}`);
        else if (id === 1008) summary.push(`松果${count}`);
        else if (id === 1034) summary.push(`美食金币${count}`);
        else if (id === 1035) summary.push(`时钟${count}秒`);
        else if (id === 1036) summary.push(`厨神券${count}`);
        else if (id === 1104) summary.push(`餐厅经验${count}`);
        else summary.push(`物品#${id}x${count}`);
    }
    return summary.join('/');
}
