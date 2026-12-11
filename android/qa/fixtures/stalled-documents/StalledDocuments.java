package com.example.shuhengqa.stalleddocs;

import android.database.*;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract.Document;
import android.provider.DocumentsContract.Root;
import android.provider.DocumentsProvider;
import java.io.*;
import java.util.*;

public final class StalledDocuments extends DocumentsProvider {
    private static final String ROOT="root", FILE="stall";
    private static final String[] ROOTS={Root.COLUMN_ROOT_ID,Root.COLUMN_DOCUMENT_ID,Root.COLUMN_TITLE,Root.COLUMN_FLAGS,Root.COLUMN_MIME_TYPES};
    private static final String[] DOCS={Document.COLUMN_DOCUMENT_ID,Document.COLUMN_DISPLAY_NAME,Document.COLUMN_FLAGS,Document.COLUMN_MIME_TYPE,Document.COLUMN_SIZE};
    @Override public boolean onCreate(){return true;}
    private static void row(MatrixCursor out,Map<String,Object> data){
        MatrixCursor.RowBuilder row=out.newRow();
        for(String column:out.getColumnNames())row.add(column,data.get(column));
    }
    @Override public Cursor queryRoots(String[] columns){
        MatrixCursor out=new MatrixCursor(columns==null?ROOTS:columns);
        Map<String,Object> root=new HashMap<>();
        root.put(Root.COLUMN_ROOT_ID,ROOT);
        root.put(Root.COLUMN_DOCUMENT_ID,ROOT);
        root.put(Root.COLUMN_TITLE,"StallFixture");
        root.put(Root.COLUMN_FLAGS,Root.FLAG_LOCAL_ONLY);
        root.put(Root.COLUMN_MIME_TYPES,"application/pdf");
        row(out,root);return out;
    }
    private static void doc(MatrixCursor out,String id){
        Map<String,Object> values=new HashMap<>();
        values.put(Document.COLUMN_DOCUMENT_ID,id);
        values.put(Document.COLUMN_DISPLAY_NAME,id.equals(ROOT)?"StallFixture":"Stall.pdf");
        values.put(Document.COLUMN_FLAGS,0);
        values.put(Document.COLUMN_MIME_TYPE,id.equals(ROOT)?Document.MIME_TYPE_DIR:"application/pdf");
        row(out,values);
    }
    @Override public Cursor queryDocument(String id,String[] columns)throws FileNotFoundException {
        MatrixCursor out=new MatrixCursor(columns==null?DOCS:columns);
        if(!id.equals(ROOT)&&!id.equals(FILE))throw new FileNotFoundException();
        doc(out,id);return out;
    }
    @Override public Cursor queryChildDocuments(String parent,String[] columns,String sort)throws FileNotFoundException {
        if(!parent.equals(ROOT))throw new FileNotFoundException();
        MatrixCursor out=new MatrixCursor(columns==null?DOCS:columns);
        doc(out,FILE);return out;
    }
    private ParcelFileDescriptor writer;
    @Override public synchronized ParcelFileDescriptor openDocument(String id,String mode,CancellationSignal signal)throws FileNotFoundException {
        if(!id.equals(FILE)||!mode.equals("r"))throw new FileNotFoundException();
        try{
            if(writer!=null)writer.close();
            ParcelFileDescriptor[] pipe=ParcelFileDescriptor.createPipe();
            writer=pipe[1];
            // Nothing is ever written. Keep the provider pipe open while the client polls/cancels.
            return pipe[0];
        }catch(IOException e){throw new FileNotFoundException();}
    }
}
