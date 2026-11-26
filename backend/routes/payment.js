const express = require('express');
const router = express.Router();
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { validatePaymentVerification } = require('razorpay/dist/utils/razorpay-utils');

// Models & Utilities
const Cart = require('../models/Cart'); 
const Order = require('../models/Order');
const User = require('../models/User');
const Product = require('../models/Product');
const calculateDistance = require('../utils/distance');

const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET
});

const MAX_SCHEDULE_DAYS = 15;

const normalizeSchedulePayload = (body = {}) => {
    const rawType = body.deliveryType === 'scheduled' ? 'scheduled' : 'instant';

    if (rawType === 'instant') {
        return {
            valid: true,
            schedule: {
                deliveryType: 'instant',
                scheduledFor: null,
                scheduledSlotLabel: ''
            }
        };
    }

    if (!body.scheduledFor) {
        return { valid: false, error: 'Please select a date and time slot for scheduled delivery.' };
    }

    const parsedDate = new Date(body.scheduledFor);
    if (Number.isNaN(parsedDate.getTime())) {
        return { valid: false, error: 'Invalid scheduled delivery date/time.' };
    }

    const now = new Date();
    const maxAllowedDate = new Date(now.getTime() + MAX_SCHEDULE_DAYS * 24 * 60 * 60 * 1000);
    maxAllowedDate.setHours(23, 59, 59, 999);

    if (parsedDate <= now) {
        return { valid: false, error: 'Scheduled time must be in the future.' };
    }

    if (parsedDate > maxAllowedDate) {
        return {
            valid: false,
            error: `Orders can only be scheduled up to ${MAX_SCHEDULE_DAYS} days in advance.`
        };
    }

    return {
        valid: true,
        schedule: {
            deliveryType: 'scheduled',
            scheduledFor: parsedDate,
            scheduledSlotLabel: typeof body.scheduledSlotLabel === 'string'
                ? body.scheduledSlotLabel.trim()
                : ''
        }
    };
};

// 1. GENERATE LINK ROUTE WITH DYNAMIC DISTANCE & DELIVERY FEE RE-CALCULATION
router.post('/generate-link', async (req, res) => {
    try {
        const { name, phone, email, userId, deliveryAddress, latitude, longitude, paymentMethod } = req.body; 
        
        if (!userId) {
            return res.status(400).json({ error: "User ID is required." });
        }

        const scheduleCheck = normalizeSchedulePayload(req.body);
        if (!scheduleCheck.valid) {
            return res.status(400).json({ error: scheduleCheck.error });
        }

        const user = await User.findById(userId);
        if (!user) {
            return res.status(404).json({ error: "User not found." });
        }

        const userLat = latitude || user.location?.latitude;
        const userLng = longitude || user.location?.longitude;

        if (!userLat || !userLng) {
            return res.status(400).json({ error: 'Please set your active delivery location coordinates.' });
        }

        // FIX: Deep populate sellerId to correctly access storeLocation
        const cart = await Cart.findOne({ userId: userId }).populate({
            path: 'items.productId',
            populate: {
                path: 'sellerId',
                select: 'storeLocation'
            }
        });

        if (!cart || cart.items.length === 0) {
            return res.status(400).json({ error: 'Your cart is empty.' });
        }

        let maxDistance = 0;
        let subtotal = 0;

        for (let item of cart.items) {
            const product = item.productId;
            if (!product) continue;

            const numericPrice = parseFloat(String(product.price).replace(/[^0-9.]/g, '')) || 0;
            subtotal += numericPrice * item.quantity;

            // FIX: Access storeLocation from populated sellerId
            const storeLoc = product.sellerId?.storeLocation;
            if (storeLoc && storeLoc.latitude && storeLoc.longitude) {
                const distance = calculateDistance(
                    userLat,
                    userLng,
                    parseFloat(storeLoc.latitude),
                    parseFloat(storeLoc.longitude)
                );

                // 1. Block if greater than 15km
                if (distance > 15) {
                    return res.status(400).json({ 
                        error: `Delivery unavailable. This shop is too far away to deliver fresh items to your current location.` 
                    });
                }

                // 2. Track the furthest shop to calculate accurate delivery fee
                if (distance > maxDistance) {
                    maxDistance = distance;
                }
            }
        }

        const calculatedDeliveryFee = Math.max(40, Math.ceil(maxDistance * 15));
        const finalTotalAmount = subtotal + calculatedDeliveryFee;

        const paymentLinkRequest = {
            amount: Math.round(finalTotalAmount * 100), 
            currency: "INR",
            description: scheduleCheck.schedule.deliveryType === 'scheduled'
                ? `Scheduled Delivery (${scheduleCheck.schedule.scheduledSlotLabel || 'Next 15 Days'})`
                : "Food Delivery Order",
            customer: {
                name: name || user?.name || "Customer",
                contact: phone || user?.phone || "+910000000000",
                email: email || user?.email || "no-reply@yourdomain.com"
            },
            notes: {
                userId: String(userId),
                deliveryAddress: deliveryAddress || "",
                paymentMethod: paymentMethod || "razorpay",
                deliveryType: scheduleCheck.schedule.deliveryType,
                scheduledFor: scheduleCheck.schedule.scheduledFor
                    ? scheduleCheck.schedule.scheduledFor.toISOString()
                    : "",
                scheduledSlotLabel: scheduleCheck.schedule.scheduledSlotLabel
            },
            notify: { sms: false, email: false },
            reminder_enable: false,
            callback_url: "https://example-callback-url.com/paymentsuccess", 
            callback_method: "get"
        };
    
        const paymentLink = await razorpay.paymentLink.create(paymentLinkRequest);
        res.json({
            payment_url: paymentLink.short_url,
            totalAmount: finalTotalAmount,
            deliveryType: scheduleCheck.schedule.deliveryType,
            scheduledFor: scheduleCheck.schedule.scheduledFor,
            scheduledSlotLabel: scheduleCheck.schedule.scheduledSlotLabel
        });
        
    } catch (error) {
        console.error("Razorpay Link Error:", error);
        res.status(500).json({ error: "Failed to generate payment link" });
    }
});

// 2. VERIFY LINK ROUTE
router.post('/verify-link', async (req, res) => {
    try {
        const { 
            razorpay_payment_id, 
            razorpay_payment_link_id, 
            razorpay_payment_link_reference_id,  
            razorpay_payment_link_status, 
            razorpay_signature 
        } = req.body;

        const isValid = validatePaymentVerification({
            "payment_link_id": razorpay_payment_link_id,
            "payment_id": razorpay_payment_id,
            "payment_link_reference_id": razorpay_payment_link_reference_id || "",
            "payment_link_status": razorpay_payment_link_status
        }, razorpay_signature, process.env.RAZORPAY_KEY_SECRET);

        if (isValid && razorpay_payment_link_status === 'paid') {
            res.json({ success: true, message: "Payment verified and order placed!" });
        } else {
            res.status(400).json({ error: "Invalid payment signature." });
        }
    } catch (error) {
        console.error("Verification Error:", error);
        res.status(500).json({ error: "Failed to verify payment." });
    }
});

// 3. WEBHOOK ROUTE
router.post('/webhook', express.json(), async (req, res) => {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    const signature = req.headers['x-razorpay-signature'];

    try {
        const expectedSignature = crypto
            .createHmac('sha256', webhookSecret)
            .update(JSON.stringify(req.body))
            .digest('hex');

        if (expectedSignature === signature) {
            const event = req.body.event;
            
            if (event === 'payment_link.paid') {
                const paymentLinkData = req.body.payload.payment_link.entity;
                const notes = paymentLinkData.notes || {};
                
                const userId = notes.userId || null; 
                const deliveryAddress = notes.deliveryAddress || "Address missing";
                const paymentId = paymentLinkData.id;
                const deliveryType = notes.deliveryType === 'scheduled' ? 'scheduled' : 'instant';
                const scheduledFor = notes.scheduledFor ? new Date(notes.scheduledFor) : null;
                const scheduledSlotLabel = notes.scheduledSlotLabel || '';

                if (!userId) {
                    console.error("❌ Webhook ignored: No userId found in payment notes.");
                    return res.status(200).send("Webhook received but ignored (missing userId)");
                }

                console.log("✅ Webhook triggered! Processing order for User:", userId);

                try {
                    const cart = await Cart.findOne({ userId: userId }).populate('items.productId');
                    
                    if (cart && cart.items.length > 0) {
                        const validItems = cart.items.filter(item => item.productId != null);
                        
                        const orderItems = validItems.map(item => ({
                            productId: item.productId._id,
                            quantity: item.quantity,
                            price: parseFloat(String(item.productId.price).replace(/[^0-9.]/g, ''))
                        }));

                        const newOrder = new Order({
                            userId: userId,
                            items: orderItems,
                            totalAmount: (paymentLinkData.amount / 100), 
                            paymentMethod: notes.paymentMethod || 'razorpay',
                            paymentStatus: 'Paid',
                            transactionId: paymentId,
                            deliveryAddress: deliveryAddress,
                            deliveryType,
                            scheduledFor: scheduledFor && !Number.isNaN(scheduledFor.getTime()) ? scheduledFor : null,
                            scheduledSlotLabel
                        });

                        await newOrder.save();

                        cart.items = [];
                        await cart.save();
                        
                        console.log("🛒 Order saved and cart cleared successfully!");
                    }
                } catch (dbError) {
                    console.error("Database Error in Webhook:", dbError);
                }
            }
            
            res.status(200).send("Webhook received");
        } else {
            console.error("❌ Invalid webhook signature");
            res.status(400).send("Invalid signature");
        }
    } catch (error) {
        console.error("Webhook Error:", error);
        res.status(500).send("Server Error");
    }
});

module.exports = router;