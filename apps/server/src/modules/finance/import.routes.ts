import multer from 'multer';
import { badRequest } from '@/core/errors';
import { defineModule, route } from '@/core/http';
import { commitImport, previewImport } from './legacy-import.service';

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 5 } });

const multipart = {
  requestBody: {
    required: true,
    content: {
      'multipart/form-data': {
        schema: {
          type: 'object',
          properties: { file: { type: 'string', format: 'binary' }, sheet: { type: 'string' }, categoryId: { type: 'string' } },
          required: ['file'],
        },
      },
    },
  },
};

function fileOf(req: { file?: Express.Multer.File }): Buffer {
  if (!req.file) throw badRequest('NO_FILE', 'Attach the .xlsx register in the "file" field');
  if (!/\.xlsx$/i.test(req.file.originalname)) throw badRequest('INVALID_FILE', 'Upload an .xlsx file (save older .xls files as .xlsx first)');
  return req.file.buffer;
}

const field = (body: unknown, key: string) => {
  const v = (body as Record<string, unknown> | undefined)?.[key];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
};

export const importRoutes = defineModule({
  prefix: 'admin/imports',
  tag: 'Finance',
  routes: [
    route({
      method: 'post',
      path: '/legacy-register/preview',
      summary: 'Dry-run an Excel register import: detected columns, parsed rows, issues and duplicates',
      permission: 'finance:import',
      rateLimit: 'export',
      middleware: [upload.single('file')],
      openapi: multipart,
      handler: async ({ req }) => {
        const categoryId = field(req.body, 'categoryId');
        if (categoryId && !/^[0-9a-f]{24}$/i.test(categoryId)) throw badRequest('INVALID_CATEGORY', 'Invalid category');
        const preview = await previewImport(fileOf(req), { sheet: field(req.body, 'sheet'), categoryId });
        return { ...preview, rows: preview.rows.slice(0, 1000) };
      },
    }),
    route({
      method: 'post',
      path: '/legacy-register/commit',
      summary: 'Import valid, non-duplicate rows (completed stays as history; current/future stays through the booking engine)',
      permission: 'finance:import',
      rateLimit: 'export',
      middleware: [upload.single('file')],
      openapi: multipart,
      handler: async ({ req, user }) => {
        const categoryId = field(req.body, 'categoryId');
        if (!categoryId || !/^[0-9a-f]{24}$/i.test(categoryId)) throw badRequest('CATEGORY_REQUIRED', 'Choose the room category to file imported rooms under');
        return commitImport(fileOf(req), { sheet: field(req.body, 'sheet'), categoryId }, user);
      },
    }),
  ],
});
