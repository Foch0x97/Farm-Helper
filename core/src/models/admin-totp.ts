import { ADMIN_OWNER_ID } from './panel-users';
import { verifyActorTotp } from './panel-totp';

export function verifyAdminTotp(input: unknown, time = Date.now()): boolean {
    return verifyActorTotp(ADMIN_OWNER_ID, input, time);
}
