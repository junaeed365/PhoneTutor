package com.phonetutor.planner;

import android.content.Context;
import android.util.AtomicFile;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

/** WebView local storage may lag visible edits when Android terminates the process. */
final class PlannerStore {
    private final AtomicFile data;
    PlannerStore(Context context) {
        data = new AtomicFile(new File(context.getNoBackupFilesDir(), "planner-state.json"));
    }

    synchronized String read() {
        try { return new String(data.readFully(), StandardCharsets.UTF_8); }
        catch (FileNotFoundException missing) { return null; }
        catch (IOException error) { return "#unreadable"; } // Handled by the shared UI's corrupt-data flow.
    }

    synchronized boolean write(String json) {
        if (json == null || json.isEmpty()) return false;
        FileOutputStream stream = null;
        try {
            stream = data.startWrite();
            stream.write(json.getBytes(StandardCharsets.UTF_8));
            stream.getFD().sync();
            data.finishWrite(stream);
            return true;
        } catch (IOException error) {
            if (stream != null) data.failWrite(stream);
            return false;
        }
    }

    synchronized void clear() { data.delete(); }
}
