const express = require('express');
const router = express.Router();
const Order = require('../models/Order');
const Cart = require('../models/Cart');
const Product = require('../models/Product');
const verifyToken = require('../middleware/verifyToken');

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
        return { valid: false, error: 'Please select a date and time slot for scheduled delivery' };
    }

    const parsedDate = new Date(body.scheduledFor);
    if (Number.isNaN(parsedDate.getTime())) {
        return { valid: false, error: 'Invalid scheduled delivery date/time' };
    }

    const now = new Date();
    const maxAllowedDate = new Date(now.getTime() + MAX_SCHEDULE_DAYS * 24 * 60 * 60 * 1000);
    maxAllowedDate.setHours(23, 59, 59, 999);

    if (parsedDate <= now) {
        return { valid: false, error: 'Scheduled time must be in the future' };
    }

    if (parsedDate > maxAllowedDate) {
        return {
            valid: false,
            error: `Orders can only be scheduled up to ${MAX_SCHEDULE_DAYS} days in advance`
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

// 1. PLACE NEW ORDER
router.post('/place', verifyToken, async (req, res) => {
    try {
        const { paymentMethod, deliveryAddress, totalAmount } = req.body;
        const scheduleCheck = normalizeSchedulePayload(req.body);

        if (!scheduleCheck.valid) {
            return res.status(400).json({ error: scheduleCheck.error });
        }

        const cart = await Cart.findOne({ userId: req.user.id }).populate('items.productId');
        
        if (!cart || cart.items.length === 0) {
            return res.status(400).json({ error: 'Your cart is empty' });
        }

        const orderItems = cart.items.map(item => ({
            productId: item.productId._id,
            quantity: item.quantity,
            price: parseFloat(String(item.productId.price).replace(/[^0-9.]/g, ''))
        }));

        const newOrder = new Order({
            userId: req.user.id,
            items: orderItems,
            totalAmount: totalAmount,
            deliveryAddress: deliveryAddress,
            paymentMethod: paymentMethod,
            paymentStatus: paymentMethod === 'cod' ? 'Pending' : 'Paid',
            ...scheduleCheck.schedule
        });

        await newOrder.save();

        cart.items = [];
        await cart.save();

        res.json({
            success: true,
            message: 'Order placed successfully!',
            orderId: newOrder._id,
            deliveryType: newOrder.deliveryType,
            scheduledFor: newOrder.scheduledFor,
            scheduledSlotLabel: newOrder.scheduledSlotLabel
        });

    } catch (error) {
        console.error("Place Order Error:", error);
        res.status(500).json({ error: 'Failed to place order' });
    }
});

// 2. GET ORDER HISTORY (MUST BE ABOVE /:id)
router.get('/history', verifyToken, async (req, res) => {
    try {
        const orders = await Order.find({ userId: req.user.id })
            .populate({
                path: 'items.productId',
                select: 'name image price sellerId', 
                populate: {
                    path: 'sellerId',
                    select: 'shopName'
                }
            })
            .sort({ createdAt: -1 });

        res.json({ success: true, orders });
    } catch (error) {
        console.error("Fetch Orders Error:", error);
        res.status(500).json({ error: 'Failed to fetch order history' });
    }
});

// 2.5 GET ORDERS SPECIFIC TO THE LOGGED-IN SELLER (MUST BE ABOVE /:id)
router.get('/seller', verifyToken, async (req, res) => {
    try {
        const sellerProducts = await Product.find({ sellerId: req.user.id }).select('_id');
        const sellerProductIds = sellerProducts.map(product => product._id);

        if (sellerProductIds.length === 0) {
            return res.json({ success: true, orders: [] }); 
        }

        const orders = await Order.find({ 'items.productId': { $in: sellerProductIds } })
            .populate('userId', 'name phone')
            .populate({
                path: 'items.productId',
                select: 'name image price sellerId',
            })
            .sort({ createdAt: -1 });

        const sellerSpecificOrders = orders.map(order => {
            const orderObj = order.toObject();
            
            orderObj.items = orderObj.items.filter(item => 
                item.productId && item.productId.sellerId.toString() === req.user.id
            );
            
            return orderObj;
        });

        res.json({ success: true, orders: sellerSpecificOrders });
    } catch (error) {
        console.error("Fetch Seller Orders Error:", error);
        res.status(500).json({ error: 'Failed to fetch seller orders' });
    }
});

// 3. GET SINGLE ORDER STATUS
router.get('/:id', verifyToken, async (req, res) => {
    try {
        const order = await Order.findById(req.params.id).populate({
            path: 'items.productId',
            populate: {
                path: 'sellerId',
                select: 'shopName contactNumber storeLocation'
            }
        });

        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
        }
        res.json({ success: true, order });
    } catch (error) {
        console.error("Fetch Single Order Error:", error);
        res.status(500).json({ error: 'Failed to fetch order status' });
    }
});

router.put('/:id/status', verifyToken, async (req, res) => {
    try {
        const { orderStatus, deliveryPartner } = req.body;
        
        const order = await Order.findById(req.params.id);
        if (!order) {
            return res.status(404).json({ error: 'Order not found' });
        }

        order.orderStatus = orderStatus;

        if (deliveryPartner) {
            order.deliveryPartner = deliveryPartner;
        }

        await order.save();
        res.json({ success: true, message: 'Status updated', order });
    } catch (error) {
        console.error("Order Status Update Error:", error);
        res.status(500).json({ error: 'Failed to update order' });
    }
});

module.exports = router;