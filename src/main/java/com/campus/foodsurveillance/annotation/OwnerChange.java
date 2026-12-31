package com.campus.foodsurveillance.annotation;

import java.lang.annotation.*;

/** Public-site owner commands. Never derive the operation or target type from client input. */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
public @interface OwnerChange {
    Kind value();

    enum Kind {
        UNDO, INSPECT, WORK_ORDER, BATCH, ACCOUNT_STATUS, ASSIGN_STALL, FORCE_LOGOUT, RECOVERY_ASSIST, POLICY, REVIEW, RECTIFY,
        STALL_CREATE, STALL_STATUS, DISH_CREATE, DISH_EDIT, DISH_STATUS, DISH_IMPORT,
        INGREDIENT_CREATE, JOB_CREATE, JOB_ARCHIVE, JOB_RESTORE, PUBLISH, REVOKE,
        INCIDENT_CREATE, INCIDENT_CHANGE, REHEARSAL,
        SUPPLIER_CREATE, SUPPLIER_STATE, RECEIVE, RECEIPTS_IMPORT, TRANSFER, RETURN_STOCK,
        LOT_STATE, LOT_CONFIRM, SERVE, RUN_REVISE, RUN_REVIEW
    }
}
