import type { APIRoute } from 'astro';
import { transaction } from '../../../lib/admin/transaction';

export const POST: APIRoute = ({ request }) => transaction(request, 'undo');
