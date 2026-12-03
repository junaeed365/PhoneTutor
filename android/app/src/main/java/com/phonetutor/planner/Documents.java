package com.phonetutor.planner;

import android.content.Context;
import android.content.Intent;
import android.content.UriPermission;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;

import org.json.JSONObject;
import java.io.InputStream;

final class Documents {
    static Intent picker(boolean syllabus) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        if (syllabus) intent.putExtra(Intent.EXTRA_MIME_TYPES,
            new String[]{"application/pdf", "image/jpeg", "image/png", "image/webp", "image/gif", "text/plain"});
        return intent;
    }

    static JSONObject selected(Context context, Uri uri, boolean syllabus) throws Exception {
        if (uri == null || !"content".equals(uri.getScheme())) throw new IllegalArgumentException("Choose a document from Files.");
        String name = "Document";
        try (Cursor cursor = context.getContentResolver().query(uri,
            new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) name = cursor.getString(0);
        }
        String mime = context.getContentResolver().getType(uri);
        JSONObject value = new JSONObject().put("name", name).put("mime", mime == null ? "application/octet-stream" : mime)
            .put("uri", uri.toString());
        if (syllabus) {
            if (!("application/pdf".equals(mime) || "image/jpeg".equals(mime) || "image/png".equals(mime) ||
                "image/webp".equals(mime) || "image/gif".equals(mime) || "text/plain".equals(mime)))
                throw new IllegalArgumentException("Choose a PDF, text file, JPEG, PNG, GIF or WebP syllabus.");
            try (InputStream stream = context.getContentResolver().openInputStream(uri)) {
                value.put("base64", Base64.encodeToString(Api.read(stream, 4 * 1024 * 1024), Base64.NO_WRAP));
            }
        }
        context.getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        return value;
    }

    static Intent open(Context context, String input) {
        Uri uri = Uri.parse(input);
        boolean granted = false;
        for (UriPermission item : context.getContentResolver().getPersistedUriPermissions()) {
            if (item.isReadPermission() && item.getUri().equals(uri)) { granted = true; break; }
        }
        if (!granted) throw new IllegalArgumentException("Select this file again to restore access.");
        String mime = context.getContentResolver().getType(uri);
        return new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime == null ? "*/*" : mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
    }

    static void release(Context context, String input) {
        Uri uri = Uri.parse(input);
        for (UriPermission item : context.getContentResolver().getPersistedUriPermissions()) {
            if (item.isReadPermission() && item.getUri().equals(uri)) {
                context.getContentResolver().releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
                break;
            }
        }
    }

    static void clear(Context context) {
        for (UriPermission item : context.getContentResolver().getPersistedUriPermissions()) {
            if (item.isReadPermission()) context.getContentResolver().releasePersistableUriPermission(item.getUri(), Intent.FLAG_GRANT_READ_URI_PERMISSION);
        }
    }
}
