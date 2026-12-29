import type { APIRoute } from 'astro';
import { transaction } from '../../../lib/admin/transaction';
import { transformTaxonomy } from '../../../lib/admin/taxonomy';

export const POST: APIRoute = ({ request }) => transaction(request, 'taxonomy', transformTaxonomy);
