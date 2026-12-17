package com.campus.foodsurveillance.trace;

import com.campus.foodsurveillance.trace.IncidentCommand.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.*;

import static com.campus.foodsurveillance.trace.TraceStore.require;

/** Task receipts attest to a physical count. Only the existing inventory ledger debits stock. */
@Component
@RequiredArgsConstructor
class RecallEvidence {
    private final TraceStore store;

    void record(long task, long actor, String note, Evidence evidence, IncidentScope.Snapshot local) {
        require(evidence!=null && evidence.lines()!=null && evidence.excluded()!=null,"请逐单登记盘点并核查候选锅次");
        var pending=new HashSet<Long>();
        local.runs().stream().filter(IncidentScope.MealRun::needsCheck).forEach(r->pending.add(r.runId()));
        for(Check check:evidence.excluded()) {
            require(pending.remove(check.runId()) && check.basis()!=null && !check.basis().isBlank(),
                    "候选锅次必须逐锅说明排除依据，不能重复");
        }
        require(pending.isEmpty(),"仍有待查锅次，核实实际使用后请先更正台账");
        var expected=new HashMap<Long,IncidentScope.Delivery>();
        local.receipts().forEach(r -> expected.put(r.receiptId(),r));
        for (Count count:evidence.lines()) {
            var receipt=expected.remove(count.receiptId());
            require(receipt!=null,"验收单重复或不属于本门店任务");
            var actual=count.counted();
            var isolated=count.isolated();
            require(actual!=null && isolated!=null && actual.signum()>=0 && isolated.signum()>=0 &&
                    isolated.compareTo(actual)<=0,"清点数量不能为负，已隔离数量不能大于实盘量");
            if (Set.of("枚","件","袋").contains(receipt.unit())) {
                require(actual.stripTrailingZeros().scale()<=0 && isolated.stripTrailingZeros().scale()<=0,
                        "该原料必须按整数清点");
            }
            if (actual.compareTo(receipt.available())!=0 || isolated.compareTo(actual)!=0) {
                require(count.difference()!=null && !count.difference().isBlank(),"请说明账实差异或未隔离部分的实际去向");
            }
        }
        require(expected.isEmpty(),"每张验收单都需清点，无库存请填写 0");
        byte[] bytes=null;
        String type=null;
        if (evidence.image()!=null && !evidence.image().isBlank()) {
            try { bytes=Base64.getDecoder().decode(evidence.image()); }
            catch (IllegalArgumentException ex) { throw new IllegalArgumentException("图片无法读取"); }
            require(bytes.length>0 && bytes.length<=2*1024*1024,"请使用 2 MB 以内的图片凭据");
            type=validate(bytes);
        }
        var payload=Map.of("lines",evidence.lines(),"excluded",evidence.excluded(),"returns",local.returns());
        store.db.update("""
                INSERT INTO recall_receipt(task_id,operator_id,evidence,reconciliation,image,media_type)
                VALUES(?,?,?,?,?,?)
                """,task,actor,note,store.encode(payload),bytes,type);
    }

    private String validate(byte[] data) {
        try(var in=new MemoryCacheImageInputStream(new ByteArrayInputStream(data))) {
            var readers=ImageIO.getImageReaders(in);
            require(readers.hasNext(),"附件须为 PNG 或 JPG 图片");
            var reader=readers.next();
            try {
                String format=reader.getFormatName().toLowerCase(Locale.ROOT);
                require(Set.of("png","jpeg").contains(format),"附件须为 PNG 或 JPG 图片");
                reader.setInput(in,true,true);
                int w=reader.getWidth(0), h=reader.getHeight(0);
                require(w>0 && h>0 && w<=8000 && h<=8000 && (long)w*h<=16000000,"凭据分辨率过高，请先压缩");
                require(reader.read(0)!=null,"凭据图片已损坏");
                return "image/"+format;
            } finally { reader.dispose(); }
        } catch (IOException e) { throw new IllegalArgumentException("凭据图片损坏，请重新选择"); }
    }
}
