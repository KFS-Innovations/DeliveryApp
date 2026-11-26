import { useFocusEffect } from '@react-navigation/native';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { 
    View, 
    Text, 
    StyleSheet, 
    TouchableOpacity, 
    ScrollView, 
    ActivityIndicator,
    StatusBar,
    Alert,
    Modal,
    TextInput,
    KeyboardAvoidingView,
    Platform
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { WebView } from 'react-native-webview'; 
import * as Location from 'expo-location'; 

const THEME = {
    primary: '#10B981',
    textDark: '#1E293B',
    textMuted: '#64748B',
    background: '#F8FAFC',
    card: '#FFFFFF',
    border: '#E2E8F0',
    success: '#059669',
    surfaceActive: '#ECFDF5'
};

const TIME_SLOTS = [
    { id: '08-09', label: '8:00 AM – 9:00 AM', hour: 8, minute: 0 },
    { id: '10-11', label: '10:00 AM – 11:00 AM', hour: 10, minute: 0 },
    { id: '13-14', label: '1:00 PM – 2:00 PM', hour: 13, minute: 0 },
    { id: '17-18', label: '5:00 PM – 6:00 PM', hour: 17, minute: 0 },
    { id: '19-20', label: '7:00 PM – 8:00 PM', hour: 19, minute: 0 },
];

const formatShortDate = (dateObj) =>
    dateObj.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

const buildNext15Days = () => {
    const now = new Date();
    const days = [];

    for (let offset = 1; offset <= 15; offset++) {
        const d = new Date(now);
        d.setDate(now.getDate() + offset);
        d.setHours(0, 0, 0, 0);

        const dayLabel = offset === 1 ? 'Tomorrow' : formatShortDate(d);
        const weekday = d.toLocaleDateString('en-IN', { weekday: 'short' });

        days.push({
            offset,
            date: d,
            dayLabel,
            weekday,
            fullDayText: offset === 1 ? 'Tomorrow' : `${weekday}, ${formatShortDate(d)}`,
        });
    }

    return days;
};

export default function CheckoutScreen({ navigation }) {
    const [loading, setLoading] = useState(true);
    const [subtotal, setSubtotal] = useState(0);
    const [deliveryFee, setDeliveryFee] = useState(0);
    
    const [paymentMethod, setPaymentMethod] = useState('upi'); 

    // Order scheduling state across the next 15 days (default: instant delivery)
    const [deliveryType, setDeliveryType] = useState('instant'); // 'instant' | 'scheduled'
    const upcomingDays = useMemo(() => buildNext15Days(), []);
    const [selectedDayOffset, setSelectedDayOffset] = useState(1);
    const [selectedSlotId, setSelectedSlotId] = useState(TIME_SLOTS[1].id);
    
    // Active address loaded from AsyncStorage
    const [activeAddress, setActiveAddress] = useState("Please select or add an address"); 
    
    const [paymentUrl, setPaymentUrl] = useState(null);
    const [isAddressModalVisible, setAddressModalVisible] = useState(false);
    
    const [houseDetails, setHouseDetails] = useState("");
    const [areaDetails, setAreaDetails] = useState("");
    const [landmark, setLandmark] = useState("");
    const [isFetchingLocation, setIsFetchingLocation] = useState(false);

    useEffect(() => {
        initializeCheckout();
    }, []);

    useFocusEffect(
        useCallback(() => {
            loadActiveAddressFromStorage();
        }, [])
    );

    const initializeCheckout = async () => {
        setLoading(true);
        await fetchCheckoutData();
        await loadActiveAddressFromStorage();
        setLoading(false);
    };

    const loadActiveAddressFromStorage = async () => {
        try {
            const cached = await AsyncStorage.getItem('cachedAddress');
            if (cached) {
                setActiveAddress(cached);
            }
        } catch (error) {
            console.error("Error loading cached address:", error);
        }
    };

    const fetchCheckoutData = async () => {
        try {
            const token = await AsyncStorage.getItem('authToken');
            const activeLat = await AsyncStorage.getItem('activeLat');
            const activeLng = await AsyncStorage.getItem('activeLng');

            const CART_API_URL = `${process.env.EXPO_PUBLIC_API_URL}/api/cart?lat=${activeLat}&lng=${activeLng}`;

            const cartRes = await fetch(CART_API_URL, {
                headers: { 'Authorization': `Bearer ${token}` }
            });
            const cartData = await cartRes.json();
            
            if (cartData) {
                setSubtotal(cartData.subtotal || 0);
                setDeliveryFee(cartData.deliveryFee || 0);
            }
        } catch (error) {
            console.error("Failed to load checkout details:", error);
        } finally {
            setLoading(false);
        }
    };  

    const handleGetCurrentLocation = async () => {
        setIsFetchingLocation(true);
        try {
            let { status } = await Location.requestForegroundPermissionsAsync();
            if (status !== 'granted') {
                Alert.alert('Permission Denied', 'Allow location access to pin your address.');
                setIsFetchingLocation(false);
                return;
            }

            let location = await Location.getCurrentPositionAsync({});
            
            await AsyncStorage.setItem('activeLat', location.coords.latitude.toString());
            await AsyncStorage.setItem('activeLng', location.coords.longitude.toString());

            let geocode = await Location.reverseGeocodeAsync({
                latitude: location.coords.latitude,
                longitude: location.coords.longitude
            });

            if (geocode.length > 0) {
                const place = geocode[0];
                const areaInfo = [place.name, place.street, place.subregion, place.city, place.postalCode].filter(Boolean).join(', ');
                setAreaDetails(areaInfo); 
            }
        } catch (error) {
            Alert.alert('Error', 'Could not fetch location.');
        } finally {
            setIsFetchingLocation(false);
        }
    };

    const handleSaveNewAddress = async () => {
        if (!houseDetails.trim() || !areaDetails.trim()) {
            return Alert.alert("Required Fields", "Please enter your House/Flat No. and Area.");
        }
        
        const fullAddress = `${houseDetails}, ${areaDetails}${landmark ? `, Near ${landmark}` : ''}`;
        
        try {
            const token = await AsyncStorage.getItem('authToken');
            const activeLat = await AsyncStorage.getItem('activeLat');
            const activeLng = await AsyncStorage.getItem('activeLng');

            const res = await fetch(`${process.env.EXPO_PUBLIC_API_URL}/api/users/address`, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}` 
                },
                body: JSON.stringify({ 
                    houseDetails, 
                    areaDetails, 
                    landmark, 
                    fullAddress,
                    location: {
                        latitude: activeLat ? parseFloat(activeLat) : null,
                        longitude: activeLng ? parseFloat(activeLng) : null
                    }
                })
            });

            const data = await res.json();
            if (data.success) {
                setActiveAddress(fullAddress); 
                await AsyncStorage.setItem('cachedAddress', fullAddress);
                
                setAddressModalVisible(false); 
                setHouseDetails("");
                setAreaDetails("");
                setLandmark("");
            } else {
                Alert.alert("Error", "Could not save address");
            }
        } catch (error) {
            Alert.alert("Error", "Network error while saving address");
        }
    };

    const totalAmount = subtotal + deliveryFee;

    const selectedSchedule = useMemo(() => {
        const dayObj = upcomingDays.find((d) => d.offset === selectedDayOffset) || upcomingDays[0];
        const slotObj = TIME_SLOTS.find((s) => s.id === selectedSlotId) || TIME_SLOTS[0];
        const slotDate = new Date(dayObj.date);
        slotDate.setHours(slotObj.hour, slotObj.minute, 0, 0);

        return {
            ...dayObj,
            ...slotObj,
            scheduledFor: slotDate.toISOString(),
            fullLabel: `${dayObj.fullDayText}, ${slotObj.label}`,
        };
    }, [upcomingDays, selectedDayOffset, selectedSlotId]);

    const handlePlaceOrder = async () => {
        if (activeAddress === "Please select or add an address" || activeAddress === "Failed to load address") {
            return Alert.alert("Delivery Address", "Please select or add a delivery address before placing your order.");
        }

        if (deliveryType === 'scheduled' && !selectedSchedule) {
            return Alert.alert("Delivery Time", "Please choose a day and time slot within the next 15 days.");
        }

        try {
            const token = await AsyncStorage.getItem('authToken');
            const myUserId = await AsyncStorage.getItem('userId'); 
            const activeLat = await AsyncStorage.getItem('activeLat');
            const activeLng = await AsyncStorage.getItem('activeLng');

            const schedulePayload =
                deliveryType === 'scheduled'
                    ? {
                          deliveryType: 'scheduled',
                          scheduledFor: selectedSchedule.scheduledFor,
                          scheduledSlotLabel: selectedSchedule.fullLabel,
                      }
                    : {
                          deliveryType: 'instant',
                          scheduledFor: null,
                          scheduledSlotLabel: '',
                      };

            const API_URL = `${process.env.EXPO_PUBLIC_API_URL}/api/payment/generate-link`;
            const response = await fetch(API_URL, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}` 
                },
                body: JSON.stringify({ 
                    amount: totalAmount,
                    userId: myUserId,
                    deliveryAddress: activeAddress,
                    paymentMethod: paymentMethod,
                    latitude: activeLat ? parseFloat(activeLat) : null,
                    longitude: activeLng ? parseFloat(activeLng) : null,
                    ...schedulePayload
                }) 
            });
            
            const data = await response.json();
            
            if (!response.ok) {
                Alert.alert("Delivery Restricted", data.error || "Selected location exceeds the 15km delivery limit.");
                return; 
            }

            if (data.totalAmount) {
                setSubtotal(data.totalAmount - deliveryFee);
            }
            
            if (data.payment_url) {
                setPaymentUrl(data.payment_url); 
            } else {
                Alert.alert("Error", "Could not generate payment link.");
            }
        } catch (error) {
            Alert.alert("Error", "Could not connect to payment server.");
        }
    };

    const verifyPaymentOnBackend = async (url) => {
        try {
            const queryString = url.split('?')[1];
            const params = {};
            if (queryString) {
                queryString.split('&').forEach(param => {
                    const [key, value] = param.split('=');
                    params[key] = decodeURIComponent(value);
                });
            }

            const VERIFY_URL = `${process.env.EXPO_PUBLIC_API_URL}/api/payment/verify-link`;
            const token = await AsyncStorage.getItem('authToken');
            
            const response = await fetch(VERIFY_URL, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify(params)
            });

            const data = await response.json();

            if (data.success) {
                Alert.alert(
                    "Payment Successful!", 
                    deliveryType === 'scheduled'
                        ? `Your order is scheduled for ${selectedSchedule.fullLabel}.`
                        : "Your order is being processed securely.",
                    [{ text: "OK", onPress: () => navigation.replace('MainTabs') }] 
                );
            } else {
                Alert.alert("Payment Failed", "We could not verify your transaction.");
            }
        } catch (error) {
            Alert.alert("Error", "Something went wrong while verifying the payment.");
        }
    };

    if (loading) {
        return (
            <View style={styles.loadingContainer}>
                <ActivityIndicator size="large" color={THEME.primary} />
            </View>
        );
    }

    const handleClosePayment = () => {
        Alert.alert(
            "Cancel Payment?",
            "Are you sure you want to close this page?\n\nIf you just completed a payment, please press 'Wait' and allow a few seconds for the page to redirect, otherwise your order will not be placed.",
            [
                { text: "Wait", style: "cancel" },
                { 
                    text: "Close Anyway", 
                    style: "destructive", 
                    onPress: () => setPaymentUrl(null) 
                }
            ]
        );
    };

    return (
        <SafeAreaView style={styles.safeArea}>
            <StatusBar barStyle="dark-content" backgroundColor={THEME.background} />
            
            <View style={styles.header}>
                <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backButton}>
                    <Feather name="arrow-left" size={24} color={THEME.textDark} />
                </TouchableOpacity>
                <Text style={styles.headerTitle}>Checkout</Text>
                <View style={{ width: 40 }} />
            </View>

            <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
                
                <Text style={styles.sectionTitle}>Delivery Address</Text>
                <View style={styles.card}>
                    <View style={styles.addressRow}>
                        <View style={styles.iconBox}>
                            <Feather name="map-pin" size={20} color={THEME.primary} />
                        </View>
                        <View style={styles.addressTextContainer}>
                            <Text style={styles.addressLabel}>Delivery Address</Text>
                            <Text style={styles.addressValue} numberOfLines={3}>{activeAddress}</Text>
                        </View>
                    </View>
                    
                    <TouchableOpacity 
                        style={styles.addNewAddressBtn} 
                        onPress={() => setAddressModalVisible(true)}
                    >
                        <Feather name="plus" size={18} color={THEME.primary} />
                        <Text style={styles.addNewAddressText}>Add New Address</Text>
                    </TouchableOpacity>
                </View>

                <Text style={styles.sectionTitle}>Delivery Timing</Text>
                <View style={styles.card}>
                    <View style={styles.scheduleModeRow}>
                        <TouchableOpacity
                            style={[
                                styles.scheduleModeBtn,
                                deliveryType === 'instant' && styles.scheduleModeBtnActive
                            ]}
                            onPress={() => setDeliveryType('instant')}
                        >
                            <Feather
                                name="zap"
                                size={16}
                                color={deliveryType === 'instant' ? THEME.primary : THEME.textMuted}
                            />
                            <Text
                                style={[
                                    styles.scheduleModeText,
                                    deliveryType === 'instant' && styles.scheduleModeTextActive
                                ]}
                            >
                                Deliver Now
                            </Text>
                        </TouchableOpacity>

                        <TouchableOpacity
                            style={[
                                styles.scheduleModeBtn,
                                deliveryType === 'scheduled' && styles.scheduleModeBtnActive
                            ]}
                            onPress={() => setDeliveryType('scheduled')}
                        >
                            <Feather
                                name="calendar"
                                size={16}
                                color={deliveryType === 'scheduled' ? THEME.primary : THEME.textMuted}
                            />
                            <Text
                                style={[
                                    styles.scheduleModeText,
                                    deliveryType === 'scheduled' && styles.scheduleModeTextActive
                                ]}
                            >
                                Schedule Order
                            </Text>
                        </TouchableOpacity>
                    </View>

                    {deliveryType === 'scheduled' && (
                        <View style={styles.slotsContainer}>
                            <Text style={styles.slotsHelperText}>
                                Choose a day:
                            </Text>
                            <ScrollView
                                horizontal
                                showsHorizontalScrollIndicator={false}
                                contentContainerStyle={styles.daysRow}
                            >
                                {upcomingDays.map((day) => {
                                    const isDaySelected = day.offset === selectedDayOffset;
                                    return (
                                        <TouchableOpacity
                                            key={day.offset}
                                            style={[
                                                styles.dayChip,
                                                isDaySelected && styles.dayChipSelected
                                            ]}
                                            onPress={() => setSelectedDayOffset(day.offset)}
                                        >
                                            <Text
                                                style={[
                                                    styles.dayWeekdayText,
                                                    isDaySelected && styles.dayTextSelected
                                                ]}
                                            >
                                                {day.weekday}
                                            </Text>
                                            <Text
                                                style={[
                                                    styles.dayDateText,
                                                    isDaySelected && styles.dayTextSelected
                                                ]}
                                            >
                                                {day.dayLabel}
                                            </Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>

                            <Text style={[styles.slotsHelperText, { marginTop: 14 }]}>
                                Select a time slot:
                            </Text>
                            <View style={styles.slotsWrap}>
                                {TIME_SLOTS.map((slot) => {
                                    const isSelected = slot.id === selectedSlotId;
                                    return (
                                        <TouchableOpacity
                                            key={slot.id}
                                            style={[
                                                styles.slotChip,
                                                isSelected && styles.slotChipSelected
                                            ]}
                                            onPress={() => setSelectedSlotId(slot.id)}
                                        >
                                            <Text
                                                style={[
                                                    styles.slotChipText,
                                                    isSelected && styles.slotChipTextSelected
                                                ]}
                                            >
                                                {slot.label}
                                            </Text>
                                        </TouchableOpacity>
                                    );
                                })}
                            </View>
                        </View>
                    )}
                </View>

                <Text style={styles.sectionTitle}>Order Summary</Text>
                <View style={styles.card}>
                    <View style={styles.summaryRow}>
                        <Text style={styles.summaryText}>Subtotal</Text>
                        <Text style={styles.summaryValue}>₹{subtotal.toFixed(2)}</Text>
                    </View>
                    <View style={styles.summaryRow}>
                        <Text style={styles.summaryText}>Delivery Fee</Text>
                        <Text style={styles.summaryValue}>₹{deliveryFee.toFixed(2)}</Text>
                    </View>
                    <View style={styles.divider} />
                    <View style={styles.summaryRow}>
                        <Text style={styles.totalText}>Total</Text>
                        <Text style={styles.totalValue}>₹{totalAmount.toFixed(2)}</Text>
                    </View>
                </View>

                <Text style={styles.sectionTitle}>Payment Method</Text>
                <View style={styles.card}>
                    <TouchableOpacity style={styles.paymentRow} onPress={() => setPaymentMethod('upi')}>
                        <View style={styles.paymentIconBox}><Feather name="smartphone" size={20} color={THEME.textDark} /></View>
                        <Text style={styles.paymentText}>UPI (GPay, PhonePe, Paytm)</Text>
                        <Feather name={paymentMethod === 'upi' ? "check-circle" : "circle"} size={22} color={paymentMethod === 'upi' ? THEME.primary : THEME.textMuted} />
                    </TouchableOpacity>
                    <View style={styles.divider} />
                    <TouchableOpacity style={styles.paymentRow} onPress={() => setPaymentMethod('card')}>
                        <View style={styles.paymentIconBox}><Feather name="credit-card" size={20} color={THEME.textDark} /></View>
                        <Text style={styles.paymentText}>Credit / Debit Card</Text>
                        <Feather name={paymentMethod === 'card' ? "check-circle" : "circle"} size={22} color={paymentMethod === 'card' ? THEME.primary : THEME.textMuted} />
                    </TouchableOpacity>
                </View>

            </ScrollView>

            <View style={styles.footer}>
                <View style={styles.footerTextContainer}>
                    <Text style={styles.footerLabel}>
                        {deliveryType === 'scheduled' ? selectedSchedule.fullLabel : 'Amount Payable'}
                    </Text>
                    <Text style={styles.footerAmount}>₹{totalAmount.toFixed(2)}</Text>
                </View>
                <TouchableOpacity style={styles.placeOrderBtn} onPress={handlePlaceOrder}>
                    <Text style={styles.placeOrderText}>Place Order</Text>
                </TouchableOpacity>
            </View>

            {/* Add New Address Modal */}
            <Modal visible={isAddressModalVisible} animationType="slide" transparent={true} onRequestClose={() => setAddressModalVisible(false)}>
                <KeyboardAvoidingView 
                    behavior={Platform.OS === 'ios' ? 'padding' : 'height'} 
                    style={styles.modalOverlay}
                >
                    <View style={styles.modalContent}>
                        <View style={styles.modalHeaderRow}>
                            <Text style={styles.modalTitle}>Add New Address</Text>
                            <TouchableOpacity onPress={() => setAddressModalVisible(false)} style={{ padding: 4 }}>
                                <Feather name="x" size={24} color={THEME.textMuted} />
                            </TouchableOpacity>
                        </View>
                        
                        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
                            
                            <TouchableOpacity style={styles.locationBtn} onPress={handleGetCurrentLocation}>
                                {isFetchingLocation ? (
                                    <ActivityIndicator size="small" color={THEME.primary} style={{ marginRight: 8 }} />
                                ) : (
                                    <Feather name="navigation" size={20} color={THEME.primary} style={{ marginRight: 8 }} />
                                )}
                                <Text style={styles.locationBtnText}>Pin Current Location</Text>
                            </TouchableOpacity>

                            <Text style={styles.inputSubLabel}>House / Flat / Block No.*</Text>
                            <TextInput
                                style={styles.addressInput}
                                placeholder="e.g. Flat 4B, Skyline Apartments"
                                placeholderTextColor={THEME.textMuted}
                                value={houseDetails}
                                onChangeText={setHouseDetails}
                            />

                            <Text style={styles.inputSubLabel}>Area / Street / Sector*</Text>
                            <TextInput
                                style={styles.addressInput}
                                placeholder="e.g. MG Road, Near City Center"
                                placeholderTextColor={THEME.textMuted}
                                value={areaDetails}
                                onChangeText={setAreaDetails}
                                multiline
                            />

                            <Text style={styles.inputSubLabel}>Landmark (Optional)</Text>
                            <TextInput
                                style={styles.addressInput}
                                placeholder="e.g. Opposite Metro Station"
                                placeholderTextColor={THEME.textMuted}
                                value={landmark}
                                onChangeText={setLandmark}
                            />

                            <TouchableOpacity style={styles.modalSaveBtn} onPress={handleSaveNewAddress}>
                                <Text style={styles.modalSaveText}>Save & Use Address</Text>
                            </TouchableOpacity>
                        </ScrollView>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            {/* Payment WebView Modal */}
            <Modal 
                visible={!!paymentUrl} 
                animationType="slide" 
                onRequestClose={handleClosePayment} 
            >
                <SafeAreaView style={{ flex: 1, backgroundColor: THEME.background }}>
                    <View style={styles.header}>
                        <TouchableOpacity onPress={handleClosePayment} style={styles.backButton}> 
                            <Feather name="x" size={24} color={THEME.textDark} />
                        </TouchableOpacity>
                        <Text style={styles.headerTitle}>Complete Payment</Text>
                        <View style={{ width: 40 }} />
                    </View>
                    
                    {paymentUrl && (
                        <WebView 
                            source={{ uri: paymentUrl }} 
                            onNavigationStateChange={(navState) => {
                                if (navState.url.includes("example-callback-url.com/paymentsuccess")) {
                                    setPaymentUrl(null); 
                                    verifyPaymentOnBackend(navState.url); 
                                }
                            }}
                        />
                    )}
                </SafeAreaView>
            </Modal>

        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    safeArea: { flex: 1, backgroundColor: THEME.background },
    loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: THEME.background },
    header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 15, backgroundColor: THEME.background },
    backButton: { padding: 8, marginLeft: -8 },
    headerTitle: { fontSize: 18, fontWeight: '700', color: THEME.textDark },
    scrollContent: { padding: 16, paddingBottom: 100 },
    sectionTitle: { fontSize: 16, fontWeight: '700', color: THEME.textDark, marginBottom: 12, marginTop: 8 },
    card: { backgroundColor: THEME.card, borderRadius: 16, padding: 16, marginBottom: 24, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.03, shadowRadius: 8, elevation: 2 },
    
    addressRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
    iconBox: { width: 40, height: 40, borderRadius: 20, backgroundColor: '#ECFDF5', justifyContent: 'center', alignItems: 'center', marginRight: 12 },
    addressTextContainer: { flex: 1, paddingRight: 8 },
    addressLabel: { fontSize: 14, fontWeight: '700', color: THEME.textDark, marginBottom: 2 },
    addressValue: { fontSize: 13, color: THEME.textMuted, lineHeight: 18 },
    
    addNewAddressBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: '#FFF',
        borderWidth: 1.5,
        borderColor: THEME.primary,
        borderStyle: 'dashed',
        borderRadius: 12,
        paddingVertical: 12,
        marginTop: 8,
    },
    addNewAddressText: { fontSize: 14, fontWeight: '700', color: THEME.primary, marginLeft: 6 },

    scheduleModeRow: { flexDirection: 'row', gap: 10 },
    scheduleModeBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingVertical: 11,
        paddingHorizontal: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: THEME.border,
        backgroundColor: THEME.background,
    },
    scheduleModeBtnActive: {
        borderColor: THEME.primary,
        backgroundColor: THEME.surfaceActive,
    },
    scheduleModeText: { fontSize: 14, fontWeight: '600', color: THEME.textMuted },
    scheduleModeTextActive: { color: THEME.success, fontWeight: '700' },
    slotsContainer: { marginTop: 14 },
    slotsHelperText: { fontSize: 13, color: THEME.textMuted, marginBottom: 10, fontWeight: '500' },
    daysRow: { gap: 8, paddingRight: 4 },
    dayChip: {
        minWidth: 74,
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: THEME.border,
        backgroundColor: THEME.background,
        alignItems: 'center',
    },
    dayChipSelected: {
        borderColor: THEME.primary,
        backgroundColor: THEME.primary,
    },
    dayWeekdayText: { fontSize: 11, fontWeight: '600', color: THEME.textMuted, marginBottom: 2 },
    dayDateText: { fontSize: 12, fontWeight: '700', color: THEME.textDark },
    dayTextSelected: { color: '#FFFFFF' },
    slotsWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    slotChip: {
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: THEME.border,
        backgroundColor: THEME.card,
    },
    slotChipSelected: {
        borderColor: THEME.primary,
        backgroundColor: THEME.primary,
    },
    slotChipText: { fontSize: 12, fontWeight: '600', color: THEME.textDark },
    slotChipTextSelected: { color: '#FFFFFF', fontWeight: '700' },
    
    summaryRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 12 },
    summaryText: { fontSize: 14, color: THEME.textMuted, fontWeight: '500' },
    summaryValue: { fontSize: 14, color: THEME.textDark, fontWeight: '600' },
    divider: { height: 1, backgroundColor: THEME.border, marginVertical: 12 },
    totalText: { fontSize: 16, color: THEME.textDark, fontWeight: '800' },
    totalValue: { fontSize: 18, color: THEME.primary, fontWeight: '800' },
    
    paymentRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
    paymentIconBox: { width: 36, height: 36, borderRadius: 8, backgroundColor: THEME.background, justifyContent: 'center', alignItems: 'center', marginRight: 12 },
    paymentText: { flex: 1, fontSize: 15, fontWeight: '600', color: THEME.textDark },
    
    footer: { position: 'absolute', bottom: 0, left: 0, right: 0, flexDirection: 'row', backgroundColor: THEME.card, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 32, borderTopWidth: 1, borderColor: THEME.border, alignItems: 'center', shadowColor: '#000', shadowOffset: { width: 0, height: -4 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 10 },
    footerTextContainer: { flex: 1 },
    footerLabel: { fontSize: 12, color: THEME.textMuted, fontWeight: '600', marginBottom: 2 },
    footerAmount: { fontSize: 20, fontWeight: '800', color: THEME.textDark },
    placeOrderBtn: { backgroundColor: THEME.primary, paddingVertical: 14, paddingHorizontal: 28, borderRadius: 12, shadowColor: THEME.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.2, shadowRadius: 8, elevation: 4 },
    placeOrderText: { color: '#FFF', fontWeight: '700', fontSize: 16 },
    
    modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
    modalContent: { backgroundColor: THEME.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 24, paddingTop: 20, maxHeight: '90%' },
    modalHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
    modalTitle: { fontSize: 18, fontWeight: '700', color: THEME.textDark },
    
    inputSubLabel: { fontSize: 13, fontWeight: '600', color: THEME.textDark, marginBottom: 6, marginTop: 12 },
    
    locationBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: THEME.surfaceActive, padding: 14, borderRadius: 12, marginBottom: 10, borderWidth: 1, borderColor: '#D1FAE5' },
    locationBtnText: { color: THEME.primary, fontWeight: '700', fontSize: 15 },
    addressInput: { borderWidth: 1, borderColor: THEME.border, borderRadius: 10, padding: 12, fontSize: 15, color: THEME.textDark, backgroundColor: THEME.background },
    
    modalSaveBtn: { padding: 16, borderRadius: 12, backgroundColor: THEME.primary, alignItems: 'center', shadowColor: THEME.primary, shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.2, shadowRadius: 8, elevation: 4, marginTop: 24 },
    modalSaveText: { color: '#FFF', fontWeight: '700', fontSize: 15 }
});