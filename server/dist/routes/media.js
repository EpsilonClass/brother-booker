import { Hono } from 'hono';
import { badRequest, notFound } from '../lib/errors.js';
const bucket = 'ProfilePhotos';
const maxFileSize = 5 * 1024 * 1024;
const allowedTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
function validFilename(filename) {
    filename = filename.trim();
    if (!filename || filename.length > 200 || filename === '.' || filename === '..' || /[\\/\0]/.test(filename)) {
        throw badRequest('Invalid image filename');
    }
    return filename;
}
function avatarPath(userId, filename) {
    return `avatars/${userId}/${filename}`;
}
export const media = new Hono()
    .post('/profile-photos', async (c) => {
    const form = await c.req.parseBody();
    const file = form.file;
    if (!(file instanceof File))
        throw badRequest('A file is required');
    if (!allowedTypes.has(file.type))
        throw badRequest('Only JPEG, PNG, and WebP images are allowed');
    if (file.size > maxFileSize)
        throw badRequest('Image must be 5 MB or smaller');
    const path = avatarPath(c.var.userId, validFilename(file.name));
    const result = await c.var.db.storage.from(bucket).upload(path, file, {
        contentType: file.type,
        upsert: true,
    });
    if (result.error)
        throw badRequest(result.error.message);
    return c.json({ bucket, path });
})
    .get('/profile-photos/:userId/:filename', async (c) => {
    const userId = c.req.param('userId');
    const filename = validFilename(c.req.param('filename'));
    if (userId !== c.var.userId) {
        const { data: profile } = await c.var.db.from('profiles').select('id').eq('id', userId).eq('active', true).maybeSingle();
        if (!profile)
            throw notFound('Profile photo not found');
    }
    const { data, error } = await c.var.db.storage.from(bucket).download(avatarPath(userId, filename));
    if (error || !data)
        throw notFound('Profile photo not found');
    return new Response(data, {
        headers: {
            'Cache-Control': 'private, max-age=3600',
            'Content-Type': data.type || 'application/octet-stream',
        },
    });
});
