package com.sweptmind.app;

import android.Manifest;
import android.database.Cursor;
import android.net.Uri;
import android.provider.ContactsContract.CommonDataKinds.Phone;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.Set;

/**
 * Finds phone numbers of contacts by name for "call somebody" tasks. Read-only on purpose:
 * it declares READ_CONTACTS alone (no WRITE_CONTACTS) and the search runs here, so the page
 * receives only the few matching contacts, never the whole address book.
 *
 * checkPermissions()/requestPermissions() come from Plugin and report the "contacts" alias.
 */
@CapacitorPlugin(
    name = "ContactLookup",
    permissions = { @Permission(strings = { Manifest.permission.READ_CONTACTS }, alias = "contacts") }
)
public class ContactLookupPlugin extends Plugin {

    private static final int MAX_CONTACTS = 5;

    @PluginMethod
    public void search(PluginCall call) {
        if (getPermissionState("contacts") != PermissionState.GRANTED) {
            call.reject("Contacts permission not granted", "PERMISSION_DENIED");
            return;
        }

        String name = call.getString("name", "");
        name = name == null ? "" : name.trim();
        JSArray contacts = new JSArray();
        if (name.isEmpty()) {
            call.resolve(new JSObject().put("contacts", contacts));
            return;
        }

        // The system's own matching: by words of the name, ignoring case and diacritics
        Uri uri = Uri.withAppendedPath(Phone.CONTENT_FILTER_URI, Uri.encode(name));
        String[] projection = { Phone.CONTACT_ID, Phone.DISPLAY_NAME, Phone.NUMBER };
        Map<Long, String> names = new LinkedHashMap<>();
        Map<Long, Set<String>> phones = new LinkedHashMap<>();

        try (Cursor cursor = getContext().getContentResolver().query(uri, projection, null, null, Phone.DISPLAY_NAME + " ASC")) {
            while (cursor != null && cursor.moveToNext()) {
                long id = cursor.getLong(0);
                String number = cursor.getString(2);
                if (number == null || number.trim().isEmpty()) continue;
                if (!phones.containsKey(id)) {
                    if (phones.size() >= MAX_CONTACTS) continue;
                    String displayName = cursor.getString(1);
                    names.put(id, displayName == null ? "" : displayName);
                    phones.put(id, new LinkedHashSet<>());
                }
                phones.get(id).add(number.trim());
            }
        } catch (Exception e) {
            call.reject("Contact lookup failed", e);
            return;
        }

        for (Map.Entry<Long, Set<String>> entry : phones.entrySet()) {
            JSObject contact = new JSObject();
            contact.put("name", names.get(entry.getKey()));
            contact.put("phones", new JSArray(entry.getValue()));
            contacts.put(contact);
        }
        call.resolve(new JSObject().put("contacts", contacts));
    }
}
